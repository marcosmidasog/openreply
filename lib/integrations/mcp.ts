import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { createInstagramContext, getUserMedia } from "@/lib/instagram/provider";
import {
  createAutomationSchema,
  createCampaign,
  updateAutomationSchema,
  updateCampaign,
} from "@/lib/campaigns/manage";
import { getCampaign, getCampaignStats, listCampaigns } from "./campaigns";
import { requireScope, type ServiceContext, type ServiceScope } from "./auth";
import { ApiError } from "./http";

type JsonSchema = Record<string, unknown>;
type Tool = {
  name: string;
  description: string;
  scope: ServiceScope;
  inputSchema: JsonSchema;
  input: z.ZodType;
  run: (context: ServiceContext, input: never) => Promise<unknown>;
};

const id = z.object({ id: z.string().min(1).max(100) }).strict();
const empty = z.object({}).strict();
const recentPosts = z
  .object({
    instagramAccountId: z.string().min(1).max(100).optional(),
    limit: z.number().int().min(1).max(25).optional(),
  })
  .strict();
const updateInput = z.object({ id: z.string().min(1).max(100), changes: updateAutomationSchema }).strict();

// JSON Schema for clients. The zod schemas stay the source of truth: refine
// rules (post choice, keywords, opening DM) are enforced when the tool runs.
const schemaOf = (schema: z.ZodType): JsonSchema => {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
  delete json.$schema;
  return json;
};

async function setActive(context: ServiceContext, campaignId: string, isActive: boolean) {
  const result = await updateCampaign(context.workspaceId, campaignId, { isActive });
  if (!result.ok) throw new ApiError(result.error, result.status);
  return { id: result.data.id, name: result.data.name, isActive: result.data.isActive };
}

const tools: Tool[] = [
  {
    name: "list_campaigns",
    scope: "campaigns:read",
    description: "List up to 100 campaigns in this workspace; use get_campaign for complete settings and destination links.",
    inputSchema: schemaOf(empty),
    input: empty,
    run: (context) => listCampaigns(context),
  },
  {
    name: "get_campaign",
    scope: "campaigns:read",
    description: "Read campaign settings and ordered destination links. Missing links are null, not invented.",
    inputSchema: schemaOf(id),
    input: id,
    run: (context, input: z.infer<typeof id>) => getCampaign(context, input.id),
  },
  {
    name: "get_campaign_stats",
    scope: "campaigns:read",
    description: "Read aggregate send outcomes and raw link requests, not recipient conversions.",
    inputSchema: schemaOf(id),
    input: id,
    run: (context, input: z.infer<typeof id>) => getCampaignStats(context, input.id),
  },
  {
    name: "list_instagram_accounts",
    scope: "campaigns:read",
    description: "List the Instagram accounts connected to this workspace. Use an account's id as instagramAccountId when creating a campaign.",
    inputSchema: schemaOf(empty),
    input: empty,
    run: (context) =>
      prisma.instagramAccount.findMany({
        where: { workspaceId: context.workspaceId },
        select: { id: true, username: true, name: true, provider: true },
        orderBy: { connectedAt: "desc" },
      }),
  },
  {
    name: "list_recent_posts",
    scope: "campaigns:read",
    description: "List an Instagram account's most recent posts and reels (up to 25), newest first. Use a post's id and permalink as postId and postUrl when creating a campaign for one specific post. Defaults to the most recently connected account.",
    inputSchema: schemaOf(recentPosts),
    input: recentPosts,
    run: async (context, input: z.infer<typeof recentPosts>) => {
      const account = await getWorkspaceInstagramAccount(context.workspaceId, input.instagramAccountId);
      if (!account) throw new ApiError("Instagram account not found", 404);
      const media = await getUserMedia({ context: await createInstagramContext(account), limit: input.limit ?? 25 });
      return media.map((post) => ({
        id: post.id,
        postUrl: post.permalink ?? null,
        type: post.media_product_type ?? post.media_type,
        caption: post.caption?.slice(0, 200) ?? null,
        publishedAt: post.timestamp,
        comments: post.comments_count ?? null,
      }));
    },
  },
  {
    name: "create_campaign",
    scope: "campaigns:write",
    description:
      "Create a comment-to-DM campaign. Choose the trigger: postId + postUrl for one post (from list_recent_posts), matchAnyPost for every post, or pendingNextReel for the next reel. Give keywords (or matchAnyWord) and the dmMessage sent to commenters. trackedDestinationUrl adds a link button. Campaigns start active unless isActive is false; confirm the details with the user before creating an active one.",
    inputSchema: schemaOf(createAutomationSchema),
    input: createAutomationSchema,
    run: async (context, input: z.infer<typeof createAutomationSchema>) => {
      const result = await createCampaign(context.workspaceId, input);
      if (!result.ok) throw new ApiError(result.error, result.status);
      return getCampaign(context, result.data.id);
    },
  },
  {
    name: "update_campaign",
    scope: "campaigns:write",
    description: "Change some settings of a campaign. Put only the fields to change in `changes`; anything left out stays as it is.",
    inputSchema: schemaOf(updateInput),
    input: updateInput,
    run: async (context, input: z.infer<typeof updateInput>) => {
      const result = await updateCampaign(context.workspaceId, input.id, input.changes);
      if (!result.ok) throw new ApiError(result.error, result.status);
      return getCampaign(context, input.id);
    },
  },
  {
    name: "pause_campaign",
    scope: "campaigns:write",
    description: "Pause a campaign so it stops sending DMs. Nothing is deleted; resume_campaign turns it back on.",
    inputSchema: schemaOf(id),
    input: id,
    run: (context, input: z.infer<typeof id>) => setActive(context, input.id, false),
  },
  {
    name: "resume_campaign",
    scope: "campaigns:write",
    description: "Turn a paused campaign back on so it sends DMs again.",
    inputSchema: schemaOf(id),
    input: id,
    run: (context, input: z.infer<typeof id>) => setActive(context, input.id, true),
  },
];

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

export function listTools(context: ServiceContext) {
  return tools
    .filter((tool) => context.scopes.includes(tool.scope))
    .map(({ name, description, inputSchema, scope }) => ({
      name,
      description,
      inputSchema,
      annotations: scope === "campaigns:read" ? READ_ONLY : WRITE,
    }));
}

export async function callTool(context: ServiceContext, name: string, args: unknown) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) {
    requireScope(context, "campaigns:read");
    throw new ApiError("Unknown tool", 404);
  }
  requireScope(context, tool.scope);
  const input = tool.input.safeParse(args);
  if (!input.success) {
    const issue = input.error.issues[0];
    throw new ApiError(`Invalid tool arguments${issue ? `: ${issue.path.join(".") || "input"} ${issue.message}` : ""}`);
  }
  return tool.run(context, input.data as never);
}

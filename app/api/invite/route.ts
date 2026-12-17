import { NextRequest } from "next/server";
import { fetchInvite, parseInviteCode } from "@/lib/discord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const code = parseInviteCode(new URL(req.url).searchParams.get("code") ?? "");
  if (!code) return Response.json({ error: "招待が不正です" }, { status: 400 });

  const { status, body } = await fetchInvite(code, null);
  if (status === 404) return Response.json({ error: "招待が無効 / 期限切れ" }, { status: 404 });
  if (status !== 200) return Response.json({ error: body.message ?? `HTTP ${status}` }, { status });

  return Response.json({
    code,
    name: body.guild?.name ?? body.channel?.name ?? code,
    description: body.guild?.description ?? null,
    icon: body.guild?.icon ?? null,
    guildId: body.guild?.id ?? null,
    members: body.approximate_member_count ?? null,
    online: body.approximate_presence_count ?? null,
    expiresAt: body.expires_at ?? null,
  });
}
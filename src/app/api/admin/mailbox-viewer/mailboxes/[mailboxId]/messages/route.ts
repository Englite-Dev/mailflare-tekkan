import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { authorizeAdminRequest } from "@/app/api/admin/update/utils";
import { MAILBOX_VIEWER_PAGE_SIZE, MAILBOX_VIEWER_STATUSES } from "../../../utils";

type Params = { params: Promise<{ mailboxId: string }> };

export async function GET(request: Request, { params }: Params) {
	const authorization = await authorizeAdminRequest(request);
	if ("error" in authorization) return authorization.error;
	const { mailboxId } = await params;
	const url = new URL(request.url);
	const status = url.searchParams.get("status") ?? "received";
	if (!MAILBOX_VIEWER_STATUSES.includes(status)) return NextResponse.json({ error: "Unknown folder" }, { status: 400 });
	const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
	const rows = await getDb(authorization.env)
		.select({
			id: messages.id,
			fromAddr: messages.fromAddr,
			toAddr: messages.toAddr,
			subject: messages.subject,
			snippet: messages.snippet,
			read: messages.read,
			createdAt: messages.createdAt,
		})
		.from(messages)
		.where(and(eq(messages.mailboxId, mailboxId), eq(messages.status, status)))
		.orderBy(desc(messages.createdAt))
		.limit(MAILBOX_VIEWER_PAGE_SIZE + 1)
		.offset(offset);
	return NextResponse.json({
		messages: rows.slice(0, MAILBOX_VIEWER_PAGE_SIZE),
		hasMore: rows.length > MAILBOX_VIEWER_PAGE_SIZE,
	});
}

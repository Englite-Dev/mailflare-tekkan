import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { authorizeAdminRequest } from "@/app/api/admin/update/utils";
import { listMessageAttachments } from "@/lib/email/attachments";

type Params = { params: Promise<{ messageId: string }> };

/** Reads a message for the inbox viewer without marking it read or touching it otherwise. */
export async function GET(request: Request, { params }: Params) {
	const authorization = await authorizeAdminRequest(request);
	if ("error" in authorization) return authorization.error;
	const { messageId } = await params;
	const [message] = await getDb(authorization.env)
		.select({
			id: messages.id,
			mailboxId: messages.mailboxId,
			fromAddr: messages.fromAddr,
			toAddr: messages.toAddr,
			ccAddr: messages.ccAddr,
			subject: messages.subject,
			textBody: messages.textBody,
			htmlBody: messages.htmlBody,
			createdAt: messages.createdAt,
		})
		.from(messages)
		.where(eq(messages.id, messageId))
		.limit(1);
	if (!message) return NextResponse.json({ error: "Not found" }, { status: 404 });
	const attachments = await listMessageAttachments(authorization.env, messageId);
	return NextResponse.json({ message, attachments });
}

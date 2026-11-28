import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { messageAttachments } from "@/db/schema";
import { authorizeAdminRequest } from "@/app/api/admin/update/utils";
import {
	getAttachmentContentDisposition,
	isPreviewableAttachmentType,
} from "@/app/api/messages/[messageId]/attachments/[attachmentId]/utils";

type Params = { params: Promise<{ messageId: string; attachmentId: string }> };

export async function GET(request: Request, { params }: Params) {
	const authorization = await authorizeAdminRequest(request);
	if ("error" in authorization) return authorization.error;
	const { messageId, attachmentId } = await params;
	const [attachment] = await getDb(authorization.env)
		.select()
		.from(messageAttachments)
		.where(and(eq(messageAttachments.id, attachmentId), eq(messageAttachments.messageId, messageId)))
		.limit(1);
	const object = attachment ? await authorization.env.BUCKET.get(attachment.r2Key) : null;
	if (!attachment || !object) return new Response("Not found", { status: 404 });

	const url = new URL(request.url);
	const inline = url.searchParams.get("download") !== "1"
		&& (attachment.disposition === "inline" || (url.searchParams.get("preview") === "1" && isPreviewableAttachmentType(attachment.contentType)));
	// Same headers as the mailbox owner's attachment route.
	const headers = new Headers();
	object.writeHttpMetadata(headers);
	headers.set("Content-Type", attachment.contentType);
	headers.set("Content-Length", String(attachment.size));
	headers.set("Content-Disposition", getAttachmentContentDisposition(attachment.filename, inline));
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set(
		"Content-Security-Policy",
		"default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'; sandbox",
	);
	headers.set("Cache-Control", "private, max-age=3600");
	return new Response(object.body, { headers });
}

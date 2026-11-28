import type { TranslationKey } from "@/lib/i18n/types";
import { authFetch } from "@/lib/auth/client";
import { resolveEmailCidUrls } from "@/lib/email/html";
import type { ViewerAttachment, ViewerMailbox, ViewerMessage, ViewerMessagePage } from "./types";

const API = "/api/admin/mailbox-viewer";

export const viewerFolders: { status: string; labelKey: TranslationKey }[] = [
	{ status: "received", labelKey: "navigation.inbox" },
	{ status: "sent", labelKey: "navigation.sent" },
	{ status: "archived", labelKey: "navigation.archived" },
	{ status: "spam", labelKey: "navigation.spam" },
	{ status: "trash", labelKey: "navigation.trash" },
];

async function getJson<T>(path: string): Promise<T> {
	const response = await authFetch(path);
	const data = (await response.json()) as T & { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Request failed");
	return data;
}

export async function fetchViewerMailboxes(): Promise<ViewerMailbox[]> {
	return (await getJson<{ mailboxes: ViewerMailbox[] }>(API)).mailboxes;
}

export function fetchViewerMessages(mailboxId: string, status: string, offset: number): Promise<ViewerMessagePage> {
	return getJson(`${API}/mailboxes/${encodeURIComponent(mailboxId)}/messages?status=${status}&offset=${offset}`);
}

export function fetchViewerMessage(messageId: string): Promise<ViewerMessage> {
	return getJson(`${API}/messages/${encodeURIComponent(messageId)}`);
}

export function getViewerAttachmentUrl(messageId: string, attachmentId: string, download = false): string {
	return `${API}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}${download ? "?download=1" : ""}`;
}

/** Points cid: images at the viewer's own attachment route, which the owner's route would refuse. */
export function resolveViewerInlineImages(html: string, messageId: string, attachments: ViewerAttachment[]): string {
	const urls = new Map<string, string>();
	for (const attachment of attachments) {
		if (attachment.contentId) urls.set(attachment.contentId.replace(/^<|>$/g, ""), getViewerAttachmentUrl(messageId, attachment.id));
	}
	return resolveEmailCidUrls(html, urls);
}

export function getMailboxAddress(mailbox: Pick<ViewerMailbox, "localPart" | "hostname">): string {
	return `${mailbox.localPart}@${mailbox.hostname}`;
}

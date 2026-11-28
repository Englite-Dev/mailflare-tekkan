"use client";

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Eye, Paperclip } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { formatUserDate } from "@/lib/time/utils";
import { cn } from "@/lib/utils";
import {
	fetchViewerMailboxes,
	fetchViewerMessage,
	fetchViewerMessages,
	getMailboxAddress,
	getViewerAttachmentUrl,
	resolveViewerInlineImages,
	viewerFolders,
} from "./utils";

const dateFormat: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export default function InboxViewerPage() {
	const { t } = useLanguage();
	const [chosenMailboxId, setMailboxId] = useState("");
	const [status, setStatus] = useState("received");
	const [messageId, setMessageId] = useState<string | null>(null);

	const mailboxes = useQuery({ queryKey: ["inbox-viewer", "mailboxes"], queryFn: fetchViewerMailboxes });
	// The first mailbox is shown until one is chosen.
	const mailboxId = chosenMailboxId || mailboxes.data?.[0]?.id || "";

	const list = useInfiniteQuery({
		queryKey: ["inbox-viewer", "messages", mailboxId, status],
		queryFn: ({ pageParam }) => fetchViewerMessages(mailboxId, status, pageParam),
		initialPageParam: 0,
		getNextPageParam: (lastPage, pages) => (lastPage.hasMore ? pages.reduce((count, page) => count + page.messages.length, 0) : undefined),
		enabled: !!mailboxId,
	});
	const rows = list.data?.pages.flatMap((page) => page.messages) ?? [];

	return (
		<div className="space-y-6">
			<div>
				<h1 className="text-2xl font-medium text-neutral-900 md:text-3xl">{t("inboxViewer.title")}</h1>
				<p className="mt-1 text-sm text-neutral-500">{t("inboxViewer.description")}</p>
			</div>

			<p className="flex items-start gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
				<Eye className="mt-0.5 h-4 w-4 shrink-0" />
				{t("inboxViewer.readOnly")}
			</p>

			<div className="flex flex-col gap-3 sm:flex-row sm:items-center">
				<Select
					aria-label={t("inboxViewer.mailbox")}
					value={mailboxId}
					onChange={(event) => {
						setMailboxId(event.target.value);
						setMessageId(null);
					}}
					containerClassName="h-10 w-full bg-white sm:w-96"
					className="px-3 text-sm"
					disabled={!mailboxes.data?.length}
				>
					{!mailboxes.data?.length && <option value="">{mailboxes.isLoading ? t("common.loading") : t("inboxViewer.noMailboxes")}</option>}
					{mailboxes.data?.map((mailbox) => (
						<option key={mailbox.id} value={mailbox.id}>
							{getMailboxAddress(mailbox)} · {mailbox.ownerName}{mailbox.disabled ? ` (${t("inboxViewer.disabled")})` : ""}
						</option>
					))}
				</Select>
				<div className="flex flex-wrap gap-1">
					{viewerFolders.map((folder) => (
						<button
							key={folder.status}
							type="button"
							onClick={() => {
								setStatus(folder.status);
								setMessageId(null);
							}}
							className={cn(
								"rounded-full px-4 py-2 text-sm font-medium transition-colors",
								status === folder.status ? "bg-blue-100 text-blue-900" : "text-neutral-600 hover:bg-white",
							)}
						>
							{t(folder.labelKey)}
						</button>
					))}
				</div>
			</div>

			{messageId ? (
				<ViewerMessageDetail messageId={messageId} onBack={() => setMessageId(null)} />
			) : (
				<section className="overflow-hidden rounded-3xl bg-white">
					{list.isLoading && (
						<div className="space-y-3 p-5">
							{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
						</div>
					)}
					{list.error && <p className="p-5 text-sm text-red-600">{list.error.message}</p>}
					{!list.isLoading && !list.error && rows.length === 0 && (
						<p className="p-5 text-sm text-neutral-500">{t("inboxViewer.empty")}</p>
					)}
					<ul className="divide-y divide-neutral-100">
						{rows.map((row) => (
							<li key={row.id}>
								<button type="button" onClick={() => setMessageId(row.id)} className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-neutral-50">
									<span className="min-w-0 flex-1">
										<span className={cn("block truncate text-sm", row.read ? "text-neutral-700" : "font-semibold text-neutral-950")}>
											{status === "sent" ? row.toAddr : row.fromAddr}
										</span>
										<span className="block truncate text-sm text-neutral-500">
											<span className={row.read ? "" : "font-medium text-neutral-900"}>{row.subject || t("inboxViewer.noSubject")}</span>
											{row.snippet ? ` — ${row.snippet}` : ""}
										</span>
									</span>
									<span className="shrink-0 text-xs text-neutral-500">{formatUserDate(row.createdAt, dateFormat)}</span>
								</button>
							</li>
						))}
					</ul>
					{list.hasNextPage && (
						<div className="border-t border-neutral-100 p-3 text-center">
							<Button variant="ghost" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
								{list.isFetchingNextPage ? t("common.loading") : t("inboxViewer.loadMore")}
							</Button>
						</div>
					)}
				</section>
			)}
		</div>
	);
}

function ViewerMessageDetail({ messageId, onBack }: { messageId: string; onBack: () => void }) {
	const { t } = useLanguage();
	const detail = useQuery({ queryKey: ["inbox-viewer", "message", messageId], queryFn: () => fetchViewerMessage(messageId) });
	const message = detail.data?.message;
	const attachments = detail.data?.attachments ?? [];
	const files = attachments.filter((attachment) => attachment.disposition !== "inline" || !attachment.contentId);

	return (
		<section className="space-y-5 rounded-3xl bg-white p-6">
			<Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
				<ArrowLeft className="h-4 w-4" />
				{t("inboxViewer.back")}
			</Button>
			{detail.isLoading && <Skeleton className="h-40 w-full" />}
			{detail.error && <p className="text-sm text-red-600">{detail.error.message}</p>}
			{message && (
				<>
					<div className="space-y-1 border-b border-neutral-100 pb-4">
						<h2 className="text-xl font-medium text-neutral-900">{message.subject || t("inboxViewer.noSubject")}</h2>
						<p className="text-sm text-neutral-600">{t("inboxViewer.from")}: {message.fromAddr}</p>
						<p className="text-sm text-neutral-600">{t("inboxViewer.to")}: {message.toAddr}</p>
						{message.ccAddr && <p className="text-sm text-neutral-600">{t("message.cc")}: {message.ccAddr}</p>}
						<p className="text-xs text-neutral-500">{formatUserDate(message.createdAt, dateFormat)}</p>
					</div>
					{message.htmlBody ? (
						<EmailHtmlRenderer key={message.id} html={resolveViewerInlineImages(message.htmlBody, message.id, attachments)} />
					) : (
						<pre className="whitespace-pre-wrap break-words font-sans text-sm text-neutral-800">{message.textBody ?? ""}</pre>
					)}
					{files.length > 0 && (
						<div className="space-y-2 border-t border-neutral-100 pt-4">
							<p className="text-sm font-medium text-neutral-900">{t("inboxViewer.attachments")}</p>
							<ul className="flex flex-wrap gap-2">
								{files.map((attachment) => (
									<li key={attachment.id}>
										<a
											href={getViewerAttachmentUrl(message.id, attachment.id, true)}
											className="inline-flex items-center gap-2 rounded-full border border-neutral-200 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50"
										>
											<Paperclip className="h-4 w-4" />
											{attachment.filename}
										</a>
									</li>
								))}
							</ul>
						</div>
					)}
				</>
			)}
		</section>
	);
}

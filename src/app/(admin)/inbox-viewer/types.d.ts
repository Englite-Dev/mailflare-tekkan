export type ViewerMailbox = {
	id: string;
	localPart: string;
	hostname: string;
	displayName: string | null;
	type: "personal" | "shared";
	disabled: boolean;
	ownerName: string;
	ownerEmail: string;
};

export type ViewerMessageRow = {
	id: string;
	fromAddr: string;
	toAddr: string;
	subject: string | null;
	snippet: string | null;
	read: boolean;
	createdAt: string;
};

export type ViewerMessagePage = {
	messages: ViewerMessageRow[];
	hasMore: boolean;
};

export type ViewerAttachment = {
	id: string;
	filename: string;
	type: string;
	size: number;
	disposition: "attachment" | "inline";
	contentId: string | null;
};

export type ViewerMessage = {
	message: {
		id: string;
		fromAddr: string;
		toAddr: string;
		ccAddr: string | null;
		subject: string | null;
		textBody: string | null;
		htmlBody: string | null;
		createdAt: string;
	};
	attachments: ViewerAttachment[];
};

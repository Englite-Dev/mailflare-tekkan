import { and, eq, or } from "drizzle-orm";
import type { getDb } from "@/db";
import { mailboxes, users } from "@/db/schema";

type Db = ReturnType<typeof getDb>;

export async function getSharedMailboxForAdmin(db: Db, mailboxId: string, adminUserId: string) {
	const [mailbox] = await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.innerJoin(users, eq(mailboxes.userId, users.id))
		// Also a shared inbox that was converted into an account this admin created.
		.where(and(eq(mailboxes.id, mailboxId), or(eq(mailboxes.userId, adminUserId), eq(users.createdByUserId, adminUserId)), eq(mailboxes.type, "shared")))
		.limit(1);
	return mailbox ?? null;
}

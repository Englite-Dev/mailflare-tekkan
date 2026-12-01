import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { domains, folders, mailboxAccess, mailboxes, messages, routingRules, users } from "@/db/schema";
import { requireUser } from "@/lib/auth/cookies";
import { hashPassword } from "@/lib/auth/password";
import { ensureBookingUsername } from "@/lib/booking/username";
import { getEnv } from "@/lib/cloudflare";
import { newId } from "@/lib/ids";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import { convertMailboxToAccountSchema } from "@/lib/validators";
import type { MailboxRouteParams } from "../types";

/**
 * Turns a mailbox into its own login account at the same address. The mailbox
 * keeps its id and routing; it, its folders, mailbox rules and every message
 * move to the new account. A personal mailbox leaves the previous owner's
 * inbox; a shared one stays shared with the previous owner as a member.
 */
export async function POST(request: Request, { params }: MailboxRouteParams) {
	const { id } = await params;
	const env = getEnv();
	const user = await requireUser(env, request);
	if (user.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

	const parsed = convertMailboxToAccountSchema.safeParse(await request.json());
	if (!parsed.success) return NextResponse.json({ error: "Password must be 8 to 128 characters" }, { status: 400 });

	const db = getDb(env);
	const access = await getMailboxAccessLevel(db, user, id);
	if (!access?.isOwner || !access.canManage) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}

	const [mailbox] = await db
		.select({ localPart: mailboxes.localPart, displayName: mailboxes.displayName, type: mailboxes.type, hostname: domains.hostname, domainOwnerId: domains.userId })
		.from(mailboxes)
		.innerJoin(domains, eq(mailboxes.domainId, domains.id))
		.where(eq(mailboxes.id, id))
		.limit(1);
	if (!mailbox) return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });

	const email = `${mailbox.localPart}@${mailbox.hostname}`.toLowerCase();
	const [registered] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
	if (registered) return NextResponse.json({ error: "This address is already an account" }, { status: 409 });

	const userId = newId("usr");
	await db.batch([
		db.insert(users).values({
			id: userId, email, passwordHash: hashPassword(parsed.data.password), name: mailbox.displayName || mailbox.localPart,
			role: "user", createdByUserId: mailbox.domainOwnerId,
		}),
		db.update(mailboxes).set({ userId }).where(eq(mailboxes.id, id)),
		db.update(messages).set({ userId }).where(eq(messages.mailboxId, id)),
		db.update(folders).set({ userId }).where(eq(folders.mailboxId, id)),
		db.update(routingRules).set({ userId }).where(and(eq(routingRules.mailboxId, id), eq(routingRules.scope, "mailbox"))),
		// A shared inbox stays shared: its members keep their grants, and the
		// admin who owned it becomes one, so the inbox stays in their list.
		...(mailbox.type === "shared"
			? [db.insert(mailboxAccess).values({ id: newId("mac"), mailboxId: id, userId: user.id, permission: "full_access", createdByUserId: user.id })]
			: []),
	]);
	await ensureBookingUsername(env, userId, email);
	return NextResponse.json({ accountId: userId }, { status: 201 });
}

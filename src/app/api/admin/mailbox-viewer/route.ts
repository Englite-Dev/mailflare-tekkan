import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { domains, mailboxes, users } from "@/db/schema";
import { authorizeAdminRequest } from "@/app/api/admin/update/utils";

/** Every mailbox, for the primary admin's read-only inbox viewer. */
export async function GET(request: Request) {
	const authorization = await authorizeAdminRequest(request);
	if ("error" in authorization) return authorization.error;
	const rows = await getDb(authorization.env)
		.select({
			id: mailboxes.id,
			localPart: mailboxes.localPart,
			hostname: domains.hostname,
			displayName: mailboxes.displayName,
			type: mailboxes.type,
			disabled: mailboxes.disabled,
			ownerName: users.name,
			ownerEmail: users.email,
		})
		.from(mailboxes)
		.innerJoin(domains, eq(mailboxes.domainId, domains.id))
		.innerJoin(users, eq(mailboxes.userId, users.id))
		.orderBy(asc(domains.hostname), asc(mailboxes.localPart));
	return NextResponse.json({ mailboxes: rows });
}

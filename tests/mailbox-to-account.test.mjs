import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailflare-mailbox-to-account-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { verifyPassword } from "./src/lib/auth/password.ts";
			export { POST as convert } from "./src/app/api/mailboxes/[id]/convert-to-account/route.ts";
			export { GET as listMembers } from "./src/app/api/mailboxes/[id]/access/route.ts";
			export { getMailboxAccessLevel } from "./src/lib/mailboxes/access.ts";
			export { getDb } from "./src/db/index.ts";
		`,
		resolveDir: root,
		sourcefile: "mailbox-to-account-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "next/headers": "next/headers.js", "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const { SqliteDatabase, applyMigrations, createSession, verifyPassword, convert, listMembers, getMailboxAccessLevel, getDb } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

async function fixture(t) {
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec(`
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES
			('admin', 'admin@one.test', 'hash', 'Admin', 'admin', 1, 1),
			('sam', 'sam@one.test', 'hash', 'Sam', 'user', 0, 2);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('one', 'admin', 'one.test', 'manual', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, display_name, type, use_all_domains, created_at) VALUES
			('mbx_admin', 'admin', 'one', 'admin', NULL, 'personal', 0, 1),
			('mbx_sales', 'admin', 'one', 'sales', 'Sales Team', 'personal', 0, 1),
			('mbx_team', 'admin', 'one', 'team', NULL, 'shared', 0, 1),
			('mbx_sam', 'sam', 'one', 'sam', NULL, 'personal', 0, 1);
		INSERT INTO mailbox_access (id, mailbox_id, user_id, permission, created_at) VALUES ('mac_sam', 'mbx_team', 'sam', 'send_as', 1);
		INSERT INTO folders (id, user_id, mailbox_id, name, created_at) VALUES ('fld', 'admin', 'mbx_sales', 'Leads', 1);
		INSERT INTO messages (id, user_id, mailbox_id, folder_id, direction, from_addr, to_addr, subject, status, read, created_at) VALUES
			('msg_sales', 'admin', 'mbx_sales', 'fld', 'inbound', 'kim@else.test', 'sales@one.test', 'Quote', 'received', 0, 10),
			('msg_admin', 'admin', 'mbx_admin', NULL, 'inbound', 'kim@else.test', 'admin@one.test', 'Hi', 'received', 0, 11);
	`);
	const env = { DB: database, MAILFLARE_RUNTIME: "node" };
	globalThis.__mailflareNodeEnv = env;
	t.after(() => { delete globalThis.__mailflareNodeEnv; });
	const sessions = { admin: await createSession(env, "admin"), sam: await createSession(env, "sam") };
	const get = (as, path, handler, params) => handler(new Request(`https://mailflare.test${path}`, { headers: { Authorization: `Bearer ${sessions[as]}` } }), { params: Promise.resolve(params) });
	const call = (as, mailboxId, password = "secret-pass") => convert(
		new Request("https://mailflare.test/x", { method: "POST", headers: { Authorization: `Bearer ${sessions[as]}`, "Content-Type": "application/json" }, body: JSON.stringify({ password }) }),
		{ params: Promise.resolve({ id: mailboxId }) },
	);
	return { database, env, call, get };
}

test("an admin turns a mailbox into an account that takes its mail along", async (t) => {
	const f = await fixture(t);
	const response = await f.call("admin", "mbx_sales");
	assert.equal(response.status, 201);
	const { accountId } = await response.json();
	const q = (sql) => f.database.db.prepare(sql).get();

	const account = q(`SELECT * FROM users WHERE id = '${accountId}'`);
	assert.equal(account.email, "sales@one.test");
	assert.equal(account.name, "Sales Team");
	assert.equal(account.role, "user");
	assert.equal(account.created_by_user_id, "admin");
	assert.ok(verifyPassword("secret-pass", account.password_hash));

	assert.equal(q("SELECT user_id FROM mailboxes WHERE id = 'mbx_sales'").user_id, accountId);
	assert.deepEqual(q("SELECT user_id, folder_id FROM messages WHERE id = 'msg_sales'"), { user_id: accountId, folder_id: "fld" });
	assert.equal(q("SELECT user_id FROM folders WHERE id = 'fld'").user_id, accountId);
	assert.equal(q("SELECT user_id FROM messages WHERE id = 'msg_admin'").user_id, "admin");

	assert.equal((await f.call("admin", "mbx_sales")).status, 404, "no longer the admin's mailbox");
});

test("a shared inbox stays shared: members keep access and the admin becomes one", async (t) => {
	const f = await fixture(t);
	const response = await f.call("admin", "mbx_team");
	assert.equal(response.status, 201);
	const { accountId } = await response.json();
	const db = getDb(f.env);
	const level = async (userId, role) => (await getMailboxAccessLevel(db, { id: userId, role }, "mbx_team"))?.permission;

	assert.equal(f.database.db.prepare("SELECT type, user_id FROM mailboxes WHERE id = 'mbx_team'").get().type, "shared");
	assert.equal(await level(accountId, "user"), "full_access");
	assert.equal(await level("sam", "user"), "send_as");
	assert.equal(await level("admin", "admin"), "full_access");

	const members = await (await f.get("admin", "/x", listMembers, { id: "mbx_team" })).json();
	assert.deepEqual(members.members.map((member) => member.userId).sort(), ["admin", "sam"]);
});

test("conversion is refused for non-admins, existing accounts and short passwords", async (t) => {
	const f = await fixture(t);
	assert.equal((await f.call("sam", "mbx_sam")).status, 403);
	assert.equal((await f.call("admin", "mbx_admin")).status, 409);
	assert.equal((await f.call("admin", "mbx_sam")).status, 404);
	assert.equal((await f.call("admin", "mbx_sales", "short")).status, 400);
	assert.equal(f.database.db.prepare("SELECT count(*) AS n FROM users").get().n, 2);
});

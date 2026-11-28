import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailflare-mailbox-viewer-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { GET as listMailboxes } from "./src/app/api/admin/mailbox-viewer/route.ts";
			export { GET as listMessages } from "./src/app/api/admin/mailbox-viewer/mailboxes/[mailboxId]/messages/route.ts";
			export { GET as getMessage } from "./src/app/api/admin/mailbox-viewer/messages/[messageId]/route.ts";
			export { GET as getAttachment } from "./src/app/api/admin/mailbox-viewer/messages/[messageId]/attachments/[attachmentId]/route.ts";
		`,
		resolveDir: root,
		sourcefile: "mailbox-viewer-test-entry.ts",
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
const { SqliteDatabase, applyMigrations, createSession, listMailboxes, listMessages, getMessage, getAttachment } =
	await import(pathToFileURL(join(directory, "entry.mjs")).href);

async function fixture(t) {
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec(`
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES
			('primary', 'owner@one.test', 'hash', 'Owner', 'admin', 1, 1),
			('admin2', 'admin2@one.test', 'hash', 'Second admin', 'admin', 0, 2),
			('sam', 'sam@one.test', 'hash', 'Sam', 'user', 0, 3);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('one', 'primary', 'one.test', 'manual', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, use_all_domains, created_at) VALUES ('mbx_sam', 'sam', 'one', 'sam', 0, 1);
		INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, text_body, status, read, created_at) VALUES
			('msg_in', 'sam', 'mbx_sam', 'inbound', 'kim@else.test', 'sam@one.test', 'Hello Sam', 'Private note', 'received', 0, 10),
			('msg_out', 'sam', 'mbx_sam', 'outbound', 'sam@one.test', 'kim@else.test', 'Reply', 'Thanks', 'sent', 1, 11);
		INSERT INTO message_attachments (id, message_id, filename, content_type, size, r2_key, disposition, created_at) VALUES
			('att', 'msg_in', 'note.txt', 'text/plain', 4, 'attachments/note', 'attachment', 10);
	`);
	const env = { DB: database, MAILFLARE_RUNTIME: "node", BUCKET: { get: async (key) => key === "attachments/note" ? { body: "note", writeHttpMetadata() {} } : null } };
	globalThis.__mailflareNodeEnv = env;
	t.after(() => { delete globalThis.__mailflareNodeEnv; });
	const sessions = Object.fromEntries(await Promise.all(["primary", "admin2", "sam"].map(async (id) => [id, await createSession(env, id)])));
	const request = (as, path) => new Request(`https://mailflare.test${path}`, { headers: { Authorization: `Bearer ${sessions[as]}` } });
	return { database, request };
}

const params = (value) => ({ params: Promise.resolve(value) });

test("only the primary admin reaches the inbox viewer", async (t) => {
	const f = await fixture(t);
	for (const as of ["admin2", "sam"]) {
		assert.equal((await listMailboxes(f.request(as, "/api/admin/mailbox-viewer"))).status, 403, as);
		assert.equal((await listMessages(f.request(as, "/x"), params({ mailboxId: "mbx_sam" }))).status, 403, as);
		assert.equal((await getMessage(f.request(as, "/x"), params({ messageId: "msg_in" }))).status, 403, as);
		assert.equal((await getAttachment(f.request(as, "/x"), params({ messageId: "msg_in", attachmentId: "att" }))).status, 403, as);
	}
});

test("the primary admin lists another account's mailboxes and folders", async (t) => {
	const f = await fixture(t);
	const mailboxes = await (await listMailboxes(f.request("primary", "/api/admin/mailbox-viewer"))).json();
	assert.deepEqual(mailboxes.mailboxes.map((mailbox) => `${mailbox.localPart}@${mailbox.hostname} (${mailbox.ownerEmail})`), ["sam@one.test (sam@one.test)"]);

	const inbox = await (await listMessages(f.request("primary", "/x?status=received"), params({ mailboxId: "mbx_sam" }))).json();
	assert.deepEqual(inbox.messages.map((message) => message.id), ["msg_in"]);
	assert.equal(inbox.hasMore, false);
	const sent = await (await listMessages(f.request("primary", "/x?status=sent"), params({ mailboxId: "mbx_sam" }))).json();
	assert.deepEqual(sent.messages.map((message) => message.id), ["msg_out"]);
	assert.equal((await listMessages(f.request("primary", "/x?status=draft"), params({ mailboxId: "mbx_sam" }))).status, 400);
});

test("reading a message and its attachment leaves the message untouched", async (t) => {
	const f = await fixture(t);
	const before = f.database.db.prepare("SELECT * FROM messages WHERE id = 'msg_in'").get();
	const response = await getMessage(f.request("primary", "/x"), params({ messageId: "msg_in" }));
	assert.equal(response.status, 200);
	const data = await response.json();
	assert.equal(data.message.textBody, "Private note");
	assert.deepEqual(data.attachments.map((attachment) => attachment.filename), ["note.txt"]);

	const attachment = await getAttachment(f.request("primary", "/x?download=1"), params({ messageId: "msg_in", attachmentId: "att" }));
	assert.equal(attachment.status, 200);
	assert.equal(await attachment.text(), "note");
	assert.match(attachment.headers.get("Content-Disposition"), /^attachment/);
	assert.equal((await getAttachment(f.request("primary", "/x"), params({ messageId: "msg_out", attachmentId: "att" }))).status, 404);

	assert.deepEqual(f.database.db.prepare("SELECT * FROM messages WHERE id = 'msg_in'").get(), before);
});

import { afterEach, beforeEach, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AuthedEnv, CurrentUser } from "../src/server/auth/middleware";
import { setDb } from "../src/server/db/client";
import { user } from "../src/server/db/schema";
import { HttpError } from "../src/server/lib/http";
import { me } from "../src/server/routes/me";
import { createTestDb } from "./helpers";

let ctx: ReturnType<typeof createTestDb>;
let current: CurrentUser;
const sam: CurrentUser = { id: "sam", name: "Sam", email: "sam@example.com", image: null, role: "user" };
const alex: CurrentUser = { id: "alex", name: "Alex", email: "alex@example.com", image: null, role: "user" };
const app = new Hono<AuthedEnv>()
  .use("*", async (c, next) => {
    c.set("user", current);
    await next();
  })
  .route("/me", me)
  .onError((err, c) => (err instanceof HttpError ? c.json({ error: err.message }, err.status) : c.json({}, 500)));

const repoSort = async () => (await app.request("/me/repo-sort")).json();
const save = (body: unknown) =>
  app.request("/me/repo-sort", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  ctx = createTestDb();
  setDb(ctx.db);
  ctx.db
    .insert(user)
    .values([
      { id: "sam", name: "Sam", email: "sam@example.com" },
      { id: "alex", name: "Alex", email: "alex@example.com" },
    ])
    .run();
  current = sam;
});
afterEach(() => ctx.cleanup());

test("is off by default and does not store a sort", async () => {
  await save({ sort: "stars-desc" });
  expect(await repoSort()).toEqual({ remember: false, sort: "name" });
});

test("stores the sort per account while turned on", async () => {
  await save({ remember: true });
  await save({ sort: "stars-desc" });
  expect(await repoSort()).toEqual({ remember: true, sort: "stars-desc" });

  current = alex;
  expect(await repoSort()).toEqual({ remember: false, sort: "name" });
});

test("turning it off resets the sort", async () => {
  await save({ remember: true, sort: "updated" });
  await save({ remember: false });
  await save({ remember: true });
  expect(await repoSort()).toEqual({ remember: true, sort: "name" });
});

test("rejects unknown values", async () => {
  expect((await save({ remember: "yes" })).status).toBe(400);
  expect((await save({ remember: true, sort: "random" })).status).toBe(400);
  expect(await repoSort()).toEqual({ remember: false, sort: "name" });
});

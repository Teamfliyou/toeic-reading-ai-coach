// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import test from "node:test";
import assert from "node:assert/strict";
import { parseAuthRedirect } from "../src/lib/authRedirect.ts";

test("parseAuthRedirect : les routes de l'application sont ignorées", () => {
  for (const hash of ["", "#", "#/", "#/exam", "#/practice/part5?category=connectors"]) assert.equal(parseAuthRedirect(hash), null);
});

test("parseAuthRedirect : lien de réinitialisation", () => {
  assert.deepEqual(parseAuthRedirect("#access_token=a.b.c&expires_in=1800&refresh_token=r1&token_type=bearer&type=recovery"), {
    kind: "recovery", accessToken: "a.b.c", refreshToken: "r1", expiresIn: 1800,
  });
});

test("parseAuthRedirect : confirmation de compte et jetons incomplets", () => {
  assert.equal(parseAuthRedirect("#access_token=a&refresh_token=r&type=signup").kind, "signup");
  assert.equal(parseAuthRedirect("#access_token=a&type=recovery"), null);
});

test("parseAuthRedirect : lien expiré, message en français", () => {
  const result = parseAuthRedirect("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid");
  assert.equal(result.kind, "error");
  assert.match(result.message, /expiré/);
});

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const queryString = require("query-string");
const { getStateFromPath } = require("@react-navigation/core");

test("query-string decodes regular and malformed link parameters", () => {
  const params = queryString.parse("redirect=%2Fhome&note=%zz&name=ERP+V2");

  assert.equal(params.redirect, "/home");
  assert.equal(params.note, "%zz");
  assert.equal(params.name, "ERP V2");
});

test("React Navigation parses a link with a malformed parameter", () => {
  const state = getStateFromPath("/login?redirect=%2Fhome&note=%zz", {
    screens: { login: "login", home: "home" },
  });

  assert.equal(state?.routes[0]?.name, "login");
  assert.deepEqual(state?.routes[0]?.params, {
    note: "%zz",
    redirect: "/home",
  });
});

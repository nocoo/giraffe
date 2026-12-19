import { expect, it } from "bun:test";
import { github } from "../../../../../tests/fixtures/factory";
import { githubUnavailableFixtures } from "../../../../../tests/fixtures/github-unavailable";
import { ApiError } from "./errors";
import { githubUnavailability } from "./github-unavailable";

it.each([
	"Resource not accessible by personal access token",
	"Repository permission was revoked",
	"SAML enforcement requires authorization",
	"SSO authorization required",
	"Single sign-on access is restricted",
	"Insufficient OAuth scope",
	"Access denied for this repository",
])("classifies permission-hidden 404 as permission_denied: %s", async (message) => {
	const gh = github(() => Response.json({ message }, { status: 404 }));
	await expect(gh.githubApi("fake", "/repositories/123")).rejects.toMatchObject({
		reasonCode: "permission_denied",
	});
});

it.each([
	{ headers: { "x-github-sso": "required; url=https://github.com/orgs/example/sso" } },
	{ details: { errors: [{ message: "Repository permission denied" }] } },
	{ details: { errors: [{ message: "Code scanning disabled; permission denied" }] } },
])("classifies auxiliary REST access restrictions as permission_denied: %j", async (extra) => {
	const gh = github(() =>
		Response.json(
			{ message: "Not Found", ...extra.details },
			{ status: 404, ...(extra.headers ? { headers: extra.headers } : {}) },
		),
	);
	await expect(gh.githubApi("fake", "/repositories/123")).rejects.toMatchObject({
		reasonCode: "permission_denied",
	});
});

it.each([
	{ extensions: { reason: "SAML permission denied" }, headers: {} },
	{ extensions: {}, headers: { "x-github-sso": "required" } },
])(
	"classifies top-level GraphQL access diagnostics as permission_denied: %j",
	async ({ extensions, headers }) => {
		const gh = github(() =>
			Response.json(
				{ data: { node: null }, errors: [{ type: "NOT_FOUND", message: "Not Found" }], extensions },
				{ headers },
			),
		);
		await gh.githubGraphql("fake", "query Node", {});
		expect(gh.graphqlErrors[0]?.reasonCode).toBe("permission_denied");
	},
);

it.each(githubUnavailableFixtures)(
	"classifies $status $code without retaining raw upstream messages",
	async ({ status, message, code }) => {
		const secret = `ghp_${"S".repeat(36)}`;
		const gh = github(() => Response.json({ message, private_diagnostics: secret }, { status }));
		try {
			await gh.githubApi("fake", "/repos/o/n/dependabot/alerts");
			throw new Error("Expected GitHub unavailable error");
		} catch (error) {
			expect(error).toMatchObject({ reasonCode: code });
			expect(JSON.stringify(error)).not.toContain(secret);
			expect(JSON.stringify(error)).not.toContain(message);
		}
	},
);

it("uses safe fallback codes for malformed error bodies and drops GraphQL diagnostics", async () => {
	for (const body of ["not json", "null", "{}", '{"message":42}']) {
		const gh = github(() => new Response(body, { status: 404 }));
		await expect(gh.githubApi("fake", "/repos/o/n/dependabot/alerts")).rejects.toMatchObject({
			reasonCode: "not_found",
		});
	}
	const gh = github(() =>
		Response.json({
			data: { repository: null },
			errors: [
				{
					type: "FORBIDDEN",
					message: "Resource not accessible by integration",
					private_diagnostics: "sensitive",
				},
			],
		}),
	);
	await gh.githubGraphql("fake", "query", {});
	expect(gh.graphqlErrors).toEqual([
		{ type: "FORBIDDEN", reasonCode: "permission_denied", path: [] },
	]);
	expect(githubUnavailability(new Error("private"))).toBeNull();
	expect(githubUnavailability(new ApiError(502, "github_error", "private"))).toBeNull();
	expect(githubUnavailability(new ApiError(404, "not_found", "private"))).toMatchObject({
		reason_code: "not_found",
	});
});

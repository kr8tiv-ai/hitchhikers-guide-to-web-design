/**
 * Existing desk tests start the interview without a live Grok login.
 * Spec 039 connection tests pass their own runtime and ignore this fixture.
 */
process.env.HH_GROK_CONNECTION_FIXTURE = "connected";

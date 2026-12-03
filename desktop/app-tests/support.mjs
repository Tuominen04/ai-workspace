// Shared by the checks: a check throws `Skip` when something it needs is missing (a model,
// the Ollama image), so the report says why instead of failing.

export class Skip extends Error {}

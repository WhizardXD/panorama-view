// Resolves the extension's absolute imports ("/common/...") to src/common/
const SRC = new URL('../src', import.meta.url).href;

export async function resolve(specifier, context, next) {
	if (specifier.startsWith('/common/')) return next(SRC + specifier, context);
	return next(specifier, context);
}

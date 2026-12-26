// A run that failed because a package or module did not resolve: the installed packages or the built folders the tests
// import are stale (a branch switched under them, a dependency added), not the code. Live: every full run of a unit failed
// on "Cannot find package" after pb switched the checkout to it, and mends could not fix what an install fixes. Pure, with
// no imports, so the mod can load it.
const RESOLUTION = /Cannot find (?:package|module)\b|ERR_MODULE_NOT_FOUND/;

export const isResolutionError = (text) => RESOLUTION.test(String(text ?? ""));

// A stop's own words (its reason, why, detail and the failing output it kept) name a resolution error.
export const isResolutionStop = (stop) => [stop?.reason, stop?.why, stop?.detail, stop?.output].some(isResolutionError);

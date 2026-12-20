export function effectiveAdminFeatureMap(
  featureKeys,
  overrides = {},
  blocked = false,
) {
  return Object.fromEntries(featureKeys.map((key) => [
    key,
    !blocked && (
      Object.prototype.hasOwnProperty.call(overrides, key)
        ? overrides[key] === true
        : true
    ),
  ]));
}

// Extra Android permission for the battery-optimisation prompt.
module.exports = ({ config }) => {
  config.android = config.android || {};
  config.android.permissions = [
    ...(config.android.permissions || []),
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  ];
  return config;
};

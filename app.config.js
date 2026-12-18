// Extra Android permission for the battery-optimisation prompt.
module.exports = ({ config }) => {
  config.android = config.android || {};
  // every cloud build gets a higher number, so a new APK always installs as an update
  if (process.env.GITHUB_RUN_NUMBER) config.android.versionCode = Number(process.env.GITHUB_RUN_NUMBER) + 1;
  config.android.permissions = [
    ...(config.android.permissions || []),
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  ];
  return config;
};

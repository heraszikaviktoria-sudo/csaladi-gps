// Puts the optional Google Maps key (Android) from .env into the app settings.
module.exports = ({ config }) => {
  const key = process.env.GOOGLE_MAPS_ANDROID_KEY || '';
  config.plugins = config.plugins.map((p) =>
    Array.isArray(p) && p[0] === 'react-native-maps' ? ['react-native-maps', { androidGoogleMapsApiKey: key }] : p,
  );
  config.android = config.android || {};
  config.android.permissions = [
    ...(config.android.permissions || []),
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  ];
  config.extra = { ...(config.extra || {}), hasAndroidMapsKey: key.length > 0 };
  return config;
};

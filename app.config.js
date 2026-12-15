// Puts the Google Maps key (Android) from .env into the app settings.
module.exports = ({ config }) => {
  config.plugins = config.plugins.map((p) =>
    Array.isArray(p) && p[0] === 'react-native-maps'
      ? ['react-native-maps', { androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_KEY }]
      : p,
  );
  return config;
};

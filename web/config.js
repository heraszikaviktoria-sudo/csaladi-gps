// Ide írd a Supabase adataidat (ugyanazok, mint az app .env fájljában)
window.CSALADI_GPS_CONFIG = {
  supabaseUrl: 'https://xxxxxxxx.supabase.co',
  supabaseKey: 'sb_publishable_xxxxxxxxxxxxxxxx',
};

// Értesítésekhez: a VAPID nyilvános kulcs (lásd TELEPITES.md)
window.CSALADI_GPS_CONFIG.vapidPublicKey = 'IDE_JON_A_VAPID_PUBLIC_KEY';

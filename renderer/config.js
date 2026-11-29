// Configuration d'Ednid Chat.
// Colle ici l'URL et la clé "anon public" de ton projet Supabase
// (Supabase > Project Settings > API). Elles seront intégrées au .exe :
// tes amis n'auront rien à configurer.
// Laisse vide pour que l'appli les demande au premier lancement.
window.EDNID_CONFIG = {
  supabaseUrl: 'https://waldhuqnmvgswzvljzgg.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndhbGRodXFubXZnc3d6dmxqemdnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NjYyMzIsImV4cCI6MjExMTU0MjIzMn0.L0Y5Hu1PXWlLUI9dVfbd-evJXAwPPwPQCETVmwhIoOA',

  // Serveurs utilisés pour relier les appels vocaux / vidéo.
  // Si un ami n'arrive pas à se connecter en vocal (box ou réseau strict),
  // ajoute un serveur TURN ici (voir README).
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

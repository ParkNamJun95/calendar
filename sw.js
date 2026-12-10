// 앱 설치(작업 표시줄·홈 화면 고정)를 위한 최소 서비스 워커.
// 캐시하지 않고 항상 네트워크에서 최신 파일을 받아요.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

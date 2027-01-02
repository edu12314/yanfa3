/* Yanfa3 — push messages that arrive while the app is closed.
   It has to sit at the site root so its scope covers the whole app. The Firebase
   config is repeated here because a service worker cannot read the app's module. */

importScripts('https://www.gstatic.com/firebasejs/11.6.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.6.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA',
  authDomain: 'yanfa3-3ebe1.firebaseapp.com',
  projectId: 'yanfa3-3ebe1',
  storageBucket: 'yanfa3-3ebe1.firebasestorage.app',
  messagingSenderId: '631110851761',
  appId: '1:631110851761:web:63455fd0e7f1330f719690'
});

var messaging = firebase.messaging();

messaging.onBackgroundMessage(function (payload) {
  var n = (payload && payload.notification) || {};
  var d = (payload && payload.data) || {};
  var title = n.title || d.title || 'ينفع';
  var body = n.body || d.body || '';
  return self.registration.showNotification(title, {
    body: body,
    icon: '/yanfa3/assets/icon-192.png',
    badge: '/yanfa3/assets/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    tag: d.tag || 'yanfa3',
    data: { url: d.url || '/yanfa3/' }
  });
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/yanfa3/';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.url.indexOf('/yanfa3/') >= 0) { try { c.focus(); } catch (e) { } try { c.navigate(url); } catch (e) { } return; }
    }
    return clients.openWindow(url);
  }));
});

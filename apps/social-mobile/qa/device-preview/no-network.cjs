const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
function forbidden() { throw new Error('OFFLINE PREVIEW: forbidden network operation'); }
net.Server.prototype.listen = forbidden;
net.Socket.prototype.connect = forbidden;
http.request = forbidden;
http.get = forbidden;
https.request = forbidden;
https.get = forbidden;
dns.lookup = forbidden;
globalThis.fetch = forbidden;

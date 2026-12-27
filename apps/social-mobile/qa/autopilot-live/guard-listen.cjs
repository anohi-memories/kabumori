const net = require('node:net');
const original = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'number' || typeof args[0] === 'object' && args[0].port !== undefined) {
    const port = typeof args[0] === 'number' ? args[0] : args[0].port;
    if (Number(port) !== 18782) throw new Error('Unexpected Metro listener port');
    if (typeof args[0] === 'object') {
      if (args[0].host && args[0].host !== '127.0.0.1') throw new Error('Unexpected Metro listen host');
      args[0] = { ...args[0], host: '127.0.0.1' };
    } else if (typeof args[1] === 'string') {
      if (!['localhost','127.0.0.1'].includes(args[1])) throw new Error('Unexpected Metro listen host');
      args[1] = '127.0.0.1';
    } else args.splice(1, 0, '127.0.0.1');
  }
  return original.apply(this, args);
};

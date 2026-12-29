// A device-wide privacy screen. The PIN is independent of the Supabase password.
(function () {
  'use strict';
  const key = 'paisawise.screenPin';
  const gate = document.getElementById('pin-gate');
  const form = gate.querySelector('form');
  const message = gate.querySelector('[role=alert]');
  let attempts = 0;
  let waitUntil = 0;
  function enabled() {
    return Boolean(localStorage.getItem(key));
  }
  async function derive(pin, salt) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
      'deriveBits'
    ]);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: new Uint8Array(salt),
        iterations: 600000,
        hash: 'SHA-256'
      },
      material,
      256
    );
    return btoa(String.fromCharCode(...new Uint8Array(bits)));
  }
  async function verify(pin) {
    if (Date.now() < waitUntil) throw Error('Please wait 30 seconds before trying again.');
    const saved = JSON.parse(localStorage.getItem(key));
    if (!saved || (await derive(pin, saved.salt)) !== saved.hash) {
      if (++attempts >= 5) {
        waitUntil = Date.now() + 30000;
        attempts = 0;
      }
      throw Error('Incorrect PIN.');
    }
    attempts = 0;
  }
  function lock() {
    if (gate.open || !enabled()) return;
    message.textContent = '';
    form.reset();
    document.documentElement.classList.add('pw-locked');
    gate.showModal();
    form.elements.pin.focus();
  }
  function unlock() {
    form.reset();
    gate.close();
    document.documentElement.classList.remove('pw-locked');
  }
  gate.oncancel = (e) => e.preventDefault();
  gate.onkeydown = (e) => e.stopPropagation();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await verify(form.elements.pin.value);
      unlock();
    } catch (err) {
      message.textContent = err.message;
      form.reset();
      form.elements.pin.focus();
    } finally {
      button.disabled = false;
    }
  };
  window.PaisaGate = {
    enabled,
    lock,
    async configure(current, next) {
      if (enabled()) await verify(current);
      if (!next) {
        localStorage.removeItem(key);
        return;
      }
      if (!/^\d{6,12}$/.test(next)) throw Error('Use 6 to 12 digits.');
      const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
      localStorage.setItem(key, JSON.stringify({ salt, hash: await derive(next, salt) }));
    }
  };
  window.addEventListener('storage', (e) => {
    if (e.key === key) enabled() ? lock() : unlock();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lock();
  });
  window.addEventListener('pagehide', lock);
  lock();
})();

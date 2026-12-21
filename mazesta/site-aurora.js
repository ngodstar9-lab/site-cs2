(() => {
  'use strict';
  if (window.__MAZESTA_AURORA_UI__) return;
  window.__MAZESTA_AURORA_UI__ = true;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  try {
    const url = new URL(location.href);
    let changed = false;
    for (const key of Array.from(url.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || ['fbclid','gclid','dclid','msclkid','mc_cid','mc_eid','ref','source','campaign'].includes(lower)) {
        url.searchParams.delete(key); changed = true;
      }
    }
    if (changed) history.replaceState(history.state, '', url.pathname + (url.search ? '?' + url.searchParams.toString() : '') + url.hash);
  } catch (_) {}

  const progress = document.createElement('div');
  progress.id = 'mazestaScrollProgress';
  progress.setAttribute('aria-hidden', 'true');
  document.body.append(progress);
  const updateScroll = () => {
    const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    progress.style.transform = 'scaleX(' + Math.min(1, Math.max(0, scrollY / max)) + ')';
    document.querySelector('.site-header')?.classList.toggle('is-scrolled', scrollY > 18);
  };
  let scrollPending = false;
  addEventListener('scroll', () => {
    if (scrollPending) return;
    scrollPending = true;
    requestAnimationFrame(() => { updateScroll(); scrollPending = false; });
  }, {passive:true});
  updateScroll();

  const revealTargets = ['.hero-copy','.hero-art','.trust-strip','.section-heading','.feature-card','.payment-panel','.plans-grid > *','.account-card','.account-data > *','.account-hero-card','.account-overview-tile','.account-security-card','.account-list-card','.download-card','.desktop-status-card','.verify-panel','.device-panel','.access-panel','.admin-panel','.admin-stat','.subscription-admin-card','.platform-tile'];
  const revealNodes = new Set();
  revealTargets.forEach(selector => $$(selector).forEach(node => revealNodes.add(node)));
  if (!reduceMotion && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('reveal-ready');
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, {threshold:.08,rootMargin:'0px 0px -35px 0px'});
    Array.from(revealNodes).forEach((node,index) => {
      node.dataset.reveal = '';
      node.style.transitionDelay = (Math.min(index % 5,4) * 55) + 'ms';
      observer.observe(node);
    });
  }

  const glowTargets = $$('.feature-card,.platform-tile,.payment-status-card,.data-tile,.admin-panel,.admin-stat,.subscription-admin-panel,.subscription-admin-card,.subscription-row,.request-card,.account-panel,.account-hero-card,.account-overview-tile,.account-security-card,.account-list-card,.user-requests-panel,.download-card,.desktop-hero,.desktop-panel,.desktop-status-card,.desktop-status-tile,.verify-panel,.device-panel,.access-panel,.access-card,.access-stat,.private-chat-panel,.delivery-package-panel');
  glowTargets.forEach(card => {
    card.addEventListener('pointermove', event => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', (event.clientX - rect.left) + 'px');
      card.style.setProperty('--my', (event.clientY - rect.top) + 'px');
    }, {passive:true});
  });

  if (!reduceMotion && matchMedia('(hover:hover) and (pointer:fine)').matches) {
    $$('.feature-card,.platform-tile,.payment-status-card,.plan-card,.desktop-status-tile,.account-overview-tile,.access-stat').forEach(card => {
      card.dataset.tilt = '';
      card.addEventListener('pointermove', event => {
        const rect = card.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width - .5;
        const y = (event.clientY - rect.top) / rect.height - .5;
        card.style.transform = 'perspective(850px) translateY(-5px) rotateX(' + (-y*3).toFixed(2) + 'deg) rotateY(' + (x*3).toFixed(2) + 'deg)';
      });
      card.addEventListener('pointerleave', () => { card.style.transform = ''; });
    });
  }

  document.addEventListener('pointerdown', event => {
    const target = event.target.closest('.btn,.primary-button,.secondary-button,.text-button');
    if (!target || reduceMotion || target.disabled) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 1.35;
    const ripple = document.createElement('span');
    ripple.className = 'ripple-wave';
    ripple.style.width = size + 'px';
    ripple.style.height = size + 'px';
    ripple.style.left = (event.clientX - rect.left - size/2) + 'px';
    ripple.style.top = (event.clientY - rect.top - size/2) + 'px';
    target.append(ripple);
    setTimeout(() => ripple.remove(), 650);
  });

  const nav = document.querySelector('#mainNav');
  const menuButton = document.querySelector('#menuToggle');
  document.addEventListener('click', event => {
    if (!nav?.classList.contains('open')) return;
    if (nav.contains(event.target) || menuButton?.contains(event.target)) return;
    nav.classList.remove('open');
    menuButton?.setAttribute('aria-expanded','false');
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav?.classList.contains('open')) {
      nav.classList.remove('open');
      menuButton?.setAttribute('aria-expanded','false');
      menuButton?.focus();
    }
  });

  const sectionLinks = $$('#mainNav a[href^="#"]');
  if (sectionLinks.length && 'IntersectionObserver' in window) {
    const sections = sectionLinks.map(link => document.querySelector(link.getAttribute('href'))).filter(Boolean);
    const activeObserver = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting).sort((a,b) => b.intersectionRatio-a.intersectionRatio)[0];
      if (!visible) return;
      sectionLinks.forEach(link => link.classList.toggle('is-active', link.getAttribute('href') === '#' + visible.target.id));
    }, {rootMargin:'-24% 0px -62% 0px',threshold:[0,.15,.35,.6]});
    sections.forEach(section => activeObserver.observe(section));
  }
  const year = document.querySelector('#year');
  if (year && !year.textContent.trim()) year.textContent = new Date().getFullYear();
  document.documentElement.classList.add('mazesta-aurora-ready');
})();
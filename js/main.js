/* ============================================================
   Exile Cheats — Landing Page Animations
   GSAP + ScrollTrigger + Canvas Particles
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {

  // ---- Header scroll state ----
  const header = document.getElementById('header');
  let lastScroll = 0;

  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    header.classList.toggle('scrolled', y > 50);
    lastScroll = y;
  }, { passive: true });

  // ---- Hero particles ----
  const canvas = document.getElementById('heroParticles');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    let w, h, particles = [], mouse = { x: -1000, y: -1000 };

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize);

    document.addEventListener('mousemove', e => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    });

    class Particle {
      constructor() { this.reset(); }
      reset() {
        this.x = Math.random() * w;
        this.y = Math.random() * h;
        this.vx = (Math.random() - 0.5) * 0.3;
        this.vy = (Math.random() - 0.5) * 0.3;
        this.r = Math.random() * 1.5 + 0.5;
        this.alpha = Math.random() * 0.3 + 0.05;
        this.baseAlpha = this.alpha;
      }
      update() {
        this.x += this.vx;
        this.y += this.vy;
        if (this.x < 0 || this.x > w) this.vx *= -1;
        if (this.y < 0 || this.y > h) this.vy *= -1;

        const dx = mouse.x - this.x;
        const dy = mouse.y - this.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 150) {
          this.alpha = this.baseAlpha + (1 - dist / 150) * 0.4;
        } else {
          this.alpha += (this.baseAlpha - this.alpha) * 0.05;
        }
      }
      draw() {
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(239, 68, 68, ${this.alpha})`;
        ctx.fill();
      }
    }

    const count = Math.min(80, Math.floor(w * h / 15000));
    for (let i = 0; i < count; i++) particles.push(new Particle());

    function drawLines() {
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const dx = particles[i].x - particles[j].x;
          const dy = particles[i].y - particles[j].y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 120) {
            ctx.beginPath();
            ctx.moveTo(particles[i].x, particles[i].y);
            ctx.lineTo(particles[j].x, particles[j].y);
            ctx.strokeStyle = `rgba(239, 68, 68, ${(1 - dist / 120) * 0.06})`;
            ctx.lineWidth = 0.5;
            ctx.stroke();
          }
        }
      }
    }

    function animate() {
      ctx.clearRect(0, 0, w, h);
      particles.forEach(p => { p.update(); p.draw(); });
      drawLines();
      requestAnimationFrame(animate);
    }
    animate();
  }

  // ---- GSAP animations ----
  gsap.registerPlugin(ScrollTrigger);

  // Hero entrance
  const heroTl = gsap.timeline({ delay: 0.3 });
  heroTl
    .from('.hero-badge', { opacity: 0, y: 20, duration: 0.6 })
    .from('.hero-shield', { opacity: 0, scale: 0.8, duration: 0.8, ease: 'back.out(1.7)' }, '-=0.3')
    .from('.hero-title', { opacity: 0, y: 30, duration: 0.7 }, '-=0.4')
    .from('.hero-description', { opacity: 0, y: 20, duration: 0.6 }, '-=0.3')
    .from('.hero-actions', { opacity: 0, y: 20, duration: 0.6 }, '-=0.3')
    .from('.hero-stats', { opacity: 0, y: 20, duration: 0.6 }, '-=0.2')
    .from('.scroll-indicator', { opacity: 0, duration: 0.5 }, '-=0.1');

  // Scroll-triggered reveals
  document.querySelectorAll('.reveal').forEach((el, i) => {
    gsap.from(el, {
      scrollTrigger: {
        trigger: el,
        start: 'top 85%',
        toggleActions: 'play none none none'
      },
      opacity: 0,
      y: 40,
      duration: 0.7,
      delay: (i % 4) * 0.1,
      ease: 'power2.out',
      clearProps: 'all'
    });
  });

  // Feature cards stagger
  gsap.utils.toArray('.feature-card').forEach((card, i) => {
    gsap.from(card, {
      scrollTrigger: {
        trigger: card,
        start: 'top 85%'
      },
      opacity: 0,
      y: 50,
      duration: 0.6,
      delay: i * 0.08,
      ease: 'power2.out'
    });
  });

  // Pricing cards
  gsap.utils.toArray('.price-card').forEach((card, i) => {
    gsap.from(card, {
      scrollTrigger: {
        trigger: card,
        start: 'top 85%'
      },
      opacity: 0,
      y: 40,
      scale: 0.95,
      duration: 0.6,
      delay: i * 0.12,
      ease: 'power2.out'
    });
  });

  // Testimonial cards
  gsap.utils.toArray('.testimonial-card').forEach((card, i) => {
    gsap.from(card, {
      scrollTrigger: {
        trigger: card,
        start: 'top 85%'
      },
      opacity: 0,
      y: 30,
      duration: 0.6,
      delay: i * 0.1,
      ease: 'power2.out'
    });
  });

  // Screenshots parallax slide
  gsap.utils.toArray('.screenshot-item').forEach((item, i) => {
    gsap.from(item, {
      scrollTrigger: {
        trigger: item,
        start: 'top 90%'
      },
      opacity: 0,
      x: 60,
      duration: 0.7,
      delay: i * 0.15,
      ease: 'power2.out'
    });
  });

  // Shield glow pulse
  gsap.to('.hero-shield', {
    filter: 'drop-shadow(0 0 60px rgba(239, 68, 68, 0.5))',
    duration: 2,
    repeat: -1,
    yoyo: true,
    ease: 'sine.inOut'
  });

  // Hero glow drift
  gsap.to('.hero-glow', {
    x: 30,
    y: -20,
    duration: 8,
    repeat: -1,
    yoyo: true,
    ease: 'sine.inOut'
  });

  gsap.to('.hero-glow-secondary', {
    x: -40,
    y: 30,
    duration: 10,
    repeat: -1,
    yoyo: true,
    ease: 'sine.inOut'
  });

  // Stat counter animation
  document.querySelectorAll('.hero-stat .value').forEach(el => {
    const text = el.textContent;
    if (text.includes('%')) {
      const num = parseFloat(text);
      gsap.from(el, {
        textContent: 0,
        duration: 2,
        delay: 1.5,
        snap: { textContent: 0.1 },
        ease: 'power2.out',
        onUpdate() {
          el.textContent = parseFloat(el.textContent).toFixed(1) + '%';
        }
      });
    } else if (text.includes('K')) {
      gsap.from(el, {
        textContent: 0,
        duration: 2,
        delay: 1.5,
        ease: 'power2.out',
        onUpdate() {
          const v = parseFloat(el.textContent);
          el.textContent = v >= 1000 ? (v / 1000).toFixed(1) + 'K+' : Math.round(v).toString();
        },
        snap: { textContent: 10 }
      });
      el.textContent = '2400';
    }
  });

  // ---- FAQ accordion ----
  document.querySelectorAll('.faq-question').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = btn.parentElement;
      const answer = item.querySelector('.faq-answer');
      const isOpen = item.classList.contains('open');

      // Close all
      document.querySelectorAll('.faq-item.open').forEach(openItem => {
        openItem.classList.remove('open');
        openItem.querySelector('.faq-answer').style.maxHeight = '0';
      });

      if (!isOpen) {
        item.classList.add('open');
        answer.style.maxHeight = answer.scrollHeight + 'px';
      }
    });
  });

  // ---- Smooth scroll for anchor links ----
  document.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      const target = document.querySelector(a.getAttribute('href'));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // ---- Mobile menu ----
  const toggle = document.getElementById('mobileToggle');
  const navLinks = document.querySelector('.nav-links');
  if (toggle && navLinks) {
    toggle.addEventListener('click', () => {
      const isOpen = navLinks.style.display === 'flex';
      navLinks.style.display = isOpen ? 'none' : 'flex';
      navLinks.style.flexDirection = 'column';
      navLinks.style.position = 'absolute';
      navLinks.style.top = 'var(--header-height)';
      navLinks.style.left = '0';
      navLinks.style.right = '0';
      navLinks.style.padding = '16px 24px';
      navLinks.style.background = 'rgba(6, 6, 11, 0.95)';
      navLinks.style.backdropFilter = 'blur(20px)';
      navLinks.style.borderBottom = '1px solid var(--border-glass)';
      if (isOpen) navLinks.removeAttribute('style');
    });
  }
});

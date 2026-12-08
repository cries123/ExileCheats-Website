/* ============================================================
   Exile Cheats — Home page only: hero particles, scroll reveals
   (GSAP + ScrollTrigger) and the back-to-top button.
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
      if (!reduceMotion) requestAnimationFrame(animate);
    }
    animate();
  }

  initSmoothScroll();
  initBackToTop();
  // Without motion, or if the animation library didn't load, everything simply stays visible.
  if (reduceMotion || typeof gsap === 'undefined' || typeof ScrollTrigger === 'undefined') return;

  // ---- GSAP animations ----
  gsap.registerPlugin(ScrollTrigger);

  // Hero entrance: copy first, then the menu preview slides in beside it
  const heroTl = gsap.timeline({ delay: 0.2, defaults: { ease: 'power2.out', clearProps: 'opacity,transform' } });
  heroTl
    .from('.hero-badge', { opacity: 0, y: 16, duration: 0.5 })
    .from('.hero-title', { opacity: 0, y: 24, duration: 0.6 }, '-=0.3')
    .from('.hero-description', { opacity: 0, y: 16, duration: 0.5 }, '-=0.35')
    .from('.hero-actions', { opacity: 0, y: 16, duration: 0.5 }, '-=0.3')
    .from('.hero-points', { opacity: 0, duration: 0.5 }, '-=0.25')
    .from('.demo-scene', { opacity: 0, y: 24, duration: 0.7 }, 0.35)
    .from('.demo-menu', { opacity: 0, y: 24, duration: 0.6 }, 0.6)
    .from('.demo-note', { opacity: 0, duration: 0.4 }, '-=0.2');

  // Scroll-triggered reveals
  document.querySelectorAll('.reveal').forEach((el) => {
    gsap.from(el, {
      scrollTrigger: {
        trigger: el,
        start: 'top 85%',
        toggleActions: 'play none none none'
      },
      opacity: 0,
      y: 16,
      duration: 0.5,
      ease: 'power2.out',
      // only clear what the tween set: 'all' also wiped inline text-align on centred headers
      clearProps: 'opacity,transform'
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
      y: 16,
      duration: 0.5,
      delay: (i % 3) * 0.06,
      ease: 'power2.out'
    });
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
});

// The menu and the FAQ accordion live in js/site.js, shared by every page.
function initSmoothScroll() {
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
}

function initBackToTop() {
  const button = document.getElementById('backToTop');
  if (!button) return;
  window.addEventListener('scroll', () => {
    button.classList.toggle('visible', window.scrollY > 600);
  }, { passive: true });
  button.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

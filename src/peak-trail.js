// PEAK · Картинка и все координаты в системе 2048 × 682.
// Вызов после добавления элемента в DOM: trail.setStage("stage1", 0.4988).
(() => {
  const photo = 'mountains.webp';
  const tracks = [
    'M 205 622 C 242 608 272 634 326 616 C 357 606 399 584 358 579 C 293 571 377 547 434 540 C 505 531 558 504 503 495 C 460 488 520 470 579 459 C 647 446 685 423 642 415 C 606 408 670 391 709 377 C 745 364 708 362 732 345 Q 762 325 783 301',
    'M 783 301 C 813 308 862 344 844 356 C 820 372 894 368 920 388 C 960 418 1026 398 1072 421 C 1121 445 1204 423 1248 403 C 1284 387 1200 387 1252 371 C 1311 353 1390 360 1415 331 C 1430 314 1357 324 1393 304 C 1435 281 1537 288 1552 254 C 1561 234 1481 251 1515 228 C 1548 206 1659 212 1662 180 C 1664 165 1610 176 1637 155 Q 1688 128 1706 92'
  ];
  const clamp = n => Math.min(1, Math.max(0, n));
  const names = [(I18n.lang==='ru'?'1 этап':tr('Этап 1')), (I18n.lang==='ru'?'2 этап':tr('Этап 2')), 'Funded'];
  // Каждый экземпляр изолирован. Внешние стили страницы не меняют геометрию.
  class PeakTrail extends HTMLElement {
    constructor() {
      super();
      const root = this.attachShadow({mode:'open'});
      root.innerHTML = `
      <style>
        :host {display:block; min-width:0; container-type:inline-size; --lime:#d0fa38}
        svg {display:block; width:100%; height:auto; aspect-ratio:2048/682; --s:1}
        .badge, .pin {transform:scale(var(--s)); transform-origin:0 0}
        .badge text {fill:white; font:bold 36px Arial,sans-serif; text-anchor:middle}
        .badge rect {fill:#101110; fill-opacity:.94;stroke:#ffffff42;stroke-width:2}
        .passed text {fill:var(--lime)}
        .base .badge{transform:translate(0,-12px) scale(var(--s))}
        .flag {color:#fafafa}
        .passed .flag {color:var(--lime)}
        .passed .badge rect{stroke:var(--lime)}
        .reached .ring {stroke:var(--lime);fill:#101110}
        .summit .badge {transform:translate(-160px,55px) scale(var(--s))}
        .back,.done,.shade {fill:none;stroke-linecap:round;stroke-linejoin:round}
        .back {stroke:white;stroke-width:5;stroke-dasharray:13 15}
        .done {stroke:var(--lime);stroke-width:7}
        .shade {stroke:#080908;stroke-opacity:.56;stroke-width:12}
        .scenery {mask:var(--trail-side-mask,url(#photo-mask))}
        @container (max-width:760px){svg{--s:1.26}.done{stroke-width:8}.back{stroke-width:6}}
        @container (max-width:570px){svg{--s:1.6}.done{stroke-width:10}.back{stroke-width:7;stroke-dasharray:19 20}.shade{stroke-width:15}}
        @container (max-width:420px){svg{--s:2}.summit .pin{transform:scale(1.4)}.done{stroke-width:12}.back{stroke-width:9;stroke-dasharray:22 22}.shade{stroke-width:19}}
        @container (max-width:570px){.summit .badge{transform:translate(-273px,126px) scale(var(--s))}}
      </style>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 682"
           preserveAspectRatio="xMidYMid meet" role="img" aria-label="Маршрут к вершине">
        <defs>
          <radialGradient id="halo"><stop stop-color="#d0fa38" stop-opacity=".85"/><stop offset="1" stop-color="#d0fa38" stop-opacity="0"/></radialGradient>
          <linearGradient id="photo-fade" x1="0" y1="0" x2="1" y2="0">
            <stop stop-color="white" stop-opacity="0"/><stop offset=".1" stop-color="white" stop-opacity=".35"/>
            <stop offset=".22" stop-color="white" stop-opacity=".8"/>
            <stop offset=".35" stop-color="white"/>
          </linearGradient>
          <linearGradient id="photo-fade-vertical" x1="0" y1="0" x2="0" y2="1">
            <stop stop-color="white" stop-opacity="0"/><stop offset=".1" stop-color="white" stop-opacity=".65"/>
            <stop offset=".2" stop-color="white"/>
          </linearGradient>
          <mask id="photo-mask" x="0" y="0" width="2048" height="682" maskUnits="userSpaceOnUse"><rect width="2048" height="682" fill="url(#photo-fade)"/></mask>
          <mask id="photo-mask-vertical" x="0" y="0" width="2048" height="682" maskUnits="userSpaceOnUse"><rect width="2048" height="682" fill="url(#photo-fade-vertical)"/></mask>
        </defs>
        <g mask="url(#photo-mask-vertical)">
          <g class="scenery">
            <image href="${photo}" width="2048" height="682"/>
            <rect width="2048" height="682" fill="#060809" opacity=".14"/>
          </g>
        </g>
        ${['shade','back','done'].map(c => tracks.map(d => '<path class="'+c+'" d="'+d+'"/>').join('')).join('')}
        ${names.map((label,i)=>`
        <g class="stop ${i===2?'summit':i===0?'base':''}">
          <g class="pin">
            ${i===2?`<g class="flag" transform="translate(-14.375 -56.25) scale(2.5)">
              <!-- Flag geometry supplied by the user: flag-2, SVG Repo. -->
              <path opacity="0.5" fill-rule="evenodd" clip-rule="evenodd" d="M6.5 1.75C6.5 1.33579 6.16421 1 5.75 1C5.33579 1 5 1.33579 5 1.75V21.75C5 22.1642 5.33579 22.5 5.75 22.5C6.16421 22.5 6.5 22.1642 6.5 21.75V13.6V3.6V1.75Z" fill="currentColor"/>
              <path d="M13.5582 3.87333L13.1449 3.70801C11.5821 3.08288 9.8712 2.9258 8.22067 3.25591L6.5 3.60004V13.6L8.22067 13.2559C9.8712 12.9258 11.5821 13.0829 13.1449 13.708C14.8385 14.3854 16.7024 14.5119 18.472 14.0695L18.5721 14.0445C19.1582 13.898 19.4361 13.2269 19.1253 12.7089L17.5647 10.1078C17.2232 9.53867 17.0524 9.25409 17.0119 8.94455C16.9951 8.81543 16.9951 8.68466 17.0119 8.55553C17.0524 8.24599 17.2232 7.96141 17.5647 7.39225L18.8432 5.26136C19.1778 4.70364 18.6711 4.01976 18.0401 4.17751C16.5513 4.54971 14.9831 4.44328 13.5582 3.87333Z" fill="currentColor"/>
            </g>`:''}
            <circle class="ring" r="13" stroke="white" fill="#121412" stroke-width="6"/>
          </g>
          <g class="badge"><rect x="-90" y="-103" width="180" height="66" rx="18"/>
          <text y="-57">${label}</text></g>
        </g>`).join('')}
        <g id="marker"><circle r="60" fill="url(#halo)"/>
          <g class="pin">
            <circle r="17" fill="#d0fa38" stroke="#293409" stroke-width="3"/></g></g>
      </svg>`;
    }
    connectedCallback() {
      const root = this.shadowRoot;
      this.svg = root.querySelector('svg');
      this.dot = root.getElementById('marker');
      this.stops = [...root.querySelectorAll('.stop')];
      this.paths = [...root.querySelectorAll('.done')];
      // Длины в SVG-единицах. Нет зависимости от ширины экрана и devicePixelRatio.
      this.lengths = this.paths.map((path,i) => {
        const len = path.getTotalLength();
        const p = path.getPointAtLength(len);
        this.stops[i+1].setAttribute('transform', 'translate('+p.x+' '+p.y+')');
        path.setAttribute('stroke-dasharray', len+' '+len);
        return len;
      });
      const base = this.paths[0].getPointAtLength(0);
      this.stops[0].setAttribute('transform', 'translate('+base.x+' '+base.y+')');
      this.stops[0].classList.toggle('passed', true);
      this.draw(this.target ?? 0);
    }
    disconnectedCallback() { cancelAnimationFrame(this.frame); }

    draw(distance) {
      this.position = distance;
      let rest = distance;
      let point;
      this.paths.forEach((path, i) => {
        const length = this.lengths[i];
        const local = Math.min(length, Math.max(0, rest));
        path.setAttribute('stroke-dashoffset', length - local);
        path.style.visibility = local > 0 ? 'visible' : 'hidden';
        this.stops[i+1].classList.toggle('reached', local >= length - 0.001);
        if (!point && (rest <= length || i === this.paths.length-1)) point = path.getPointAtLength(local);
        rest -= length;
      });
      // Три постоянные подписи. Подтверждение меняет цвет, а не место финиша.
      const activated = this.stage === 'funded' && distance >= this.target - 0.001;
      this.stops[1].classList.toggle('passed', this.stage !== 'stage1' && distance >= this.lengths[0]);
      this.stops[2].classList.toggle('passed', activated);
      this.dot.setAttribute('transform', 'translate('+point.x+' '+point.y+')');
    }

    // Доля прибыли от 0 до 1. Статус приходит с сервера отдельно.
    setStage(stage, progress = 0, {animate = true, duration = 550} = {}) {
      const funded = stage === 'funded';
      const i = funded ? 1 : ['stage1','stage2'].indexOf(stage);
      if (i < 0 || !Number.isFinite(progress)) throw new TypeError(tr('Проверьте этап и прогресс'));
      if (!this.isConnected) throw new Error(tr('Сначала добавьте peak-trail на страницу'));
      const fraction = funded ? 1 : clamp(progress);
      const start = this.lengths.slice(0,i).reduce((sum,x)=>sum+x,0);
      const target = start + fraction * this.lengths[i];
      this.svg.setAttribute('aria-label', funded ? tr('Funded. Оба этапа пройдены') : names[i]+tr(', цель по прибыли выполнена на ')+Math.round(100*fraction)+'%');
      this.stage = stage;
      if (animate && target === this.target) {
        this.draw(this.position);
        return;
      }
      cancelAnimationFrame(this.frame);
      this.target = target;
      if (!animate || !(duration > 0) || !Number.isFinite(duration) ||
          matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.draw(target);
        return;
      }
      const from = this.position;
      const t0 = performance.now();
      const tick = time => {
        const t = clamp((time-t0)/duration);
        const ease = t*t*(3-2*t);
        this.draw(t === 1 ? target : from + (target-from)*ease);
        if (t < 1) this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    }
  }
  if (!customElements.get('peak-trail')) customElements.define('peak-trail',PeakTrail);
})();

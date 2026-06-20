// /**
//  * SkyCast Premium Cities Modal Component
//  * Zbudowany od zera na bazie Efektu 06 (Lens Parallax Depth) z pliku makiety.
//  * Bezpośrednia i niezawodna integracja z elementem #show-all oraz openMeteo.js.
//  */

// const FALLBACK_CITIES_REGISTRY = [
//     { name: "Tokyo", lat: 35.6762, lon: 139.6503 },
//     { name: "Delhi", lat: 28.6139, lon: 77.2090 },
//     { name: "Shanghai", lat: 31.2304, lon: 121.4737 },
//     { name: "Dhaka", lat: 23.8103, lon: 90.4125 },
//     { name: "São Paulo", lat: -23.5505, lon: -46.6333 },
//     { name: "Mexico City", lat: 19.4326, lon: -99.1332 },
//     { name: "Cairo", lat: 30.0444, lon: 31.2357 },
//     { name: "Beijing", lat: 39.9042, lon: 116.4074 },
//     { name: "Mumbai", lat: 19.0760, lon: 72.8777 },
//     { name: "Osaka", lat: 34.6937, lon: 135.5023 },
//     { name: "Istanbul", lat: 41.0082, lon: 28.9784 },
//     { name: "London", lat: 51.5074, lon: -0.1278 },
//     { name: "New York", lat: 40.7128, lon: -74.0060 },
//     { name: "Paris", lat: 48.8566, lon: 2.3522 },
//     { name: "Seoul", lat: 37.5665, lon: 126.9780 },
//     { name: "Warsaw", lat: 52.2297, lon: 21.0122 },
//     { name: "Berlin", lat: 52.5200, lon: 13.4050 },
//     { name: "Rome", lat: 41.9028, lon: 12.4964 },
//     { name: "Madrid", lat: 40.4168, lon: -3.7038 },
//     { name: "Bangkok", lat: 13.7563, lon: 100.5018 }
// ];

// export function initCitiesModal(weatherIcons) {
//     console.log("🏙️ [CitiesModal] Inicjalizacja modułu miast...");

//     const modal = document.getElementById('cities-modal');
//     const modalBackdrop = document.getElementById('modal-backdrop');
//     const modalWindow = document.getElementById('modal-window');
//     const closeBtn = document.getElementById('close-cities-modal');
//     const citiesListContainer = document.getElementById('modal-cities-list');
//     const scrollContainer = document.getElementById('modal-scroll-container');
//     const showAllSpan = document.getElementById('show-all');

//     if (!modal || !modalBackdrop || !modalWindow || !citiesListContainer || !scrollContainer) {
//         console.warn("⚠️ [CitiesModal] Nie odnaleziono struktury modala w drzewie DOM.");
//         return;
//     }

//     if (typeof ScrollTrigger !== 'undefined') {
//         gsap.registerPlugin(ScrollTrigger);
//     } else {
//         console.error("❌ [CitiesModal] Brak załadowanego skryptu ScrollTrigger!");
//         return;
//     }

//     // Konfiguracja kontenera przewijania pod wymagania mechaniki Scrub ScrollTriggera
//     scrollContainer.style.overflowY = 'auto';
//     scrollContainer.style.webkitOverflowScrolling = 'touch';
//     scrollContainer.style.scrollBehavior = 'auto';
//     scrollContainer.style.setProperty('overscroll-behavior', 'contain');

//     // Wstrzyknięcie stylów CSS dla Lens Parallax (Efekt 06)
//     const styleId = 'modal-lens-parallax-core-styles';
//     if (!document.getElementById(styleId)) {
//         const style = document.createElement('style');
//         style.id = styleId;
//         style.innerHTML = `
//             .lens-parallax-item {
//                 will-change: transform, opacity, filter;
//                 transform-style: preserve-3d;
//                 backface-visibility: hidden;
//             }
//             .inner-icon, .inner-content {
//                 will-change: transform;
//             }
//             @keyframes pulseMacSkeleton {
//                 0%, 100% { opacity: 0.05; }
//                 50% { opacity: 0.15; }
//             }
//             .skeleton-pulse {
//                 animation: pulseMacSkeleton 1.5s infinite ease-in-out;
//             }
//         `;
//         document.head.appendChild(style);
//     }

//     /**
//      * RESET SILNIKA SCROLLTRIGGER (ZAPOBIEGANIE DUPLIKATOM)
//      */
//     const killScrollEngine = () => {
//         const triggers = ScrollTrigger.getAll();
//         triggers.forEach(trigger => {
//             if (trigger.vars.scroller === scrollContainer) {
//                 trigger.kill();
//             }
//         });
//     };

//     /**
//      * GENEROWANIE TIMELINE ZGODNIE Z EFEKTEM 06 Z INDEX.HTML
//      */
//     const buildLensParallaxEngine = () => {
//         killScrollEngine();

//         const cards = citiesListContainer.querySelectorAll('.lens-parallax-item');
//         if (!cards.length) return;

//         cards.forEach((card) => {
//             const icon = card.querySelector('.inner-icon');
//             const content = card.querySelector('.inner-content');

//             // Implementacja 1:1 mapowania zachowania i osi czasu z dostarczonej makiety
//             const tl = gsap.timeline({
//                 scrollTrigger: {
//                     trigger: card,
//                     scroller: scrollContainer,
//                     start: "top bottom",
//                     end: "bottom top",
//                     scrub: 0.5,
//                     invalidateOnRefresh: true
//                 }
//             });

//             tl.fromTo(card,
//                 { opacity: 0, y: 60, scale: 0.92, filter: "blur(12px)" },
//                 { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.35, ease: "power2.out" }
//             )
//                 .fromTo(icon, { y: 30 }, { y: -5, duration: 0.35 }, "<")
//                 .fromTo(content, { y: -15 }, { y: 5, duration: 0.35 }, "<")

//                 .to(card, { duration: 0.4 }) // Stabilne plateau ostrości w punkcie centralnym modala

//                 .to(card, {
//                     opacity: 0,
//                     y: -60,
//                     scale: 0.92,
//                     filter: "blur(12px)",
//                     duration: 0.35,
//                     ease: "power2.in"
//                 })
//                 .to(icon, { y: -30, duration: 0.35 }, "<")
//                 .to(content, { y: 15, duration: 0.35 }, "<");
//         });

//         ScrollTrigger.refresh();
//     };

//     /**
//      * SKELETON LOADER
//      */
//     const showLoadingSkeletons = () => {
//         citiesListContainer.innerHTML = Array.from({ length: 6 }).map(() => `
//             <div class="flex items-center justify-between p-4 rounded-2xl bg-white/5 border border-white/5 skeleton-pulse">
//                 <div class="flex items-center gap-4">
//                     <div class="w-11 h-11 rounded-xl bg-white/10"></div>
//                     <div class="space-y-2">
//                         <div class="h-4 w-28 bg-white/10 rounded"></div>
//                         <div class="h-3 w-16 bg-white/10 rounded opacity-50"></div>
//                     </div>
//                 </div>
//                 <div class="h-6 w-10 bg-white/10 rounded-lg"></div>
//             </div>
//         `).join('');
//     };

//     /**
//      * POBIERANIE POGODY I RENDEROWANIE KART (STRUKTURA Z INDEX.HTML)
//      */
//     const loadModalCitiesData = async () => {
//         showLoadingSkeletons();

//         try {
//             const chunkSize = 25;
//             const weatherResults = [];

//             // Agregacja zapytań (batching) zgodna z Twoim openMeteo.js
//             for (let i = 0; i < FALLBACK_CITIES_REGISTRY.length; i += chunkSize) {
//                 const chunk = FALLBACK_CITIES_REGISTRY.slice(i, i + chunkSize);
//                 const lats = chunk.map(c => c.lat).join(',');
//                 const lons = chunk.map(c => c.lon).join(',');

//                 const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current_weather=true&timezone=auto`;
//                 const response = await fetch(url);
//                 if (!response.ok) throw new Error(`HTTP Error ${response.status}`);

//                 const data = await response.json();
//                 if (Array.isArray(data)) {
//                     weatherResults.push(...data);
//                 } else {
//                     weatherResults.push(data);
//                 }
//             }

//             citiesListContainer.innerHTML = '';
//             const activeUnit = window.currentUnit || localStorage.getItem('tempUnit') || 'C';

//             FALLBACK_CITIES_REGISTRY.forEach((city, idx) => {
//                 const current = weatherResults[idx]?.current_weather;
//                 if (!current) return;

//                 let temp = Math.round(current.temperature);
//                 const code = current.weathercode;
//                 const isDay = current.is_day;

//                 if (activeUnit === 'F') {
//                     temp = Math.round((temp * 9) / 5 + 32);
//                 }

//                 // Bezpieczne mapowanie kluczy ikon pogodowych z utils/weatherUtils.js
//                 let iconKey = "cloudy";
//                 if (window.skycastManager && typeof window.skycastManager.mapWMOToIcon === 'function') {
//                     iconKey = window.skycastManager.mapWMOToIcon(code, isDay);
//                 } else if (code === 0) {
//                     iconKey = isDay ? "sunny" : "clearNight";
//                 }
//                 const iconUrl = weatherIcons?.[iconKey] || weatherIcons?.["cloudy"] || 'assets/weather/cloudy.json';

//                 // Implementacja czystej makiety struktury: elementy .inner-icon oraz .inner-content
//                 const card = document.createElement('div');
//                 card.className = "lens-parallax-item flex items-center justify-between p-4 rounded-2xl bg-white/[0.02] hover:bg-white/[0.05] border border-white/[0.04] cursor-pointer select-none transition-colors duration-200";
//                 card.dataset.lat = city.lat;
//                 card.dataset.lon = city.lon;
//                 card.dataset.name = city.name;

//                 card.innerHTML = `
//                     <div class="flex items-center gap-4 pointer-events-none">
//                         <div class="inner-icon w-11 h-11 shrink-0 flex items-center justify-center bg-white/5 rounded-xl overflow-hidden">
//                             <dotlottie-player 
//                                 src="${iconUrl}" 
//                                 background="transparent" 
//                                 speed="1" 
//                                 style="width: 42px; height: 42px;" 
//                                 loop 
//                                 autoplay>
//                             </dotlottie-player>
//                         </div>
//                         <div class="inner-content flex flex-col">
//                             <span class="font-semibold text-[16px] font-sora tracking-tight text-white">${city.name}</span>
//                             <span class="text-white/40 text-[11px]">WMO Code: ${code}</span>
//                         </div>
//                     </div>
//                     <div class="flex items-center gap-2 pointer-events-none">
//                         <span class="font-bold text-xl font-sora tracking-tight text-white">${temp}°${activeUnit}</span>
//                     </div>
//                 `;

//                 // Logika interakcji i komunikacji wstecznej z main.js
//                 card.addEventListener('click', (e) => {
//                     const lat = parseFloat(e.currentTarget.dataset.lat);
//                     const lon = parseFloat(e.currentTarget.dataset.lon);

//                     window.LAT = lat;
//                     window.LON = lon;

//                     if (window.skycastScheduler && typeof window.skycastScheduler.start === 'function') {
//                         window.skycastScheduler.start(lat, lon);
//                     }
//                     if (typeof window.updateActiveView === 'function') window.updateActiveView();
//                     if (typeof window.updateLocationName === 'function') window.updateLocationName(lat, lon);

//                     closeCitiesModal();
//                 });

//                 // Apple Elastic Pressures Feedback
//                 card.addEventListener('mouseenter', () => gsap.to(card, { scale: 1.015, duration: 0.3 }));
//                 card.addEventListener('mouseleave', () => gsap.to(card, { scale: 1, duration: 0.3 }));
//                 card.addEventListener('mousedown', () => gsap.to(card, { scale: 0.98, duration: 0.1 }));

//                 citiesListContainer.appendChild(card);
//             });

//             // Opóźnienie wyliczeń geometrii gwarantujące, że przeglądarka sparsowała layout DOM
//             setTimeout(() => {
//                 buildLensParallaxEngine();
//             }, 150);

//         } catch (err) {
//             console.error("❌ [CitiesModal] Potok integracyjny Open-Meteo zgłosił błąd:", err);
//             citiesListContainer.innerHTML = `
//                 <div class="p-6 text-center text-white/50 text-xs">
//                     <p>Wystąpił problem podczas pobierania pogody dla miast regionalnych.</p>
//                 </div>
//             `;
//         }
//     };

//     /**
//      * PROCEDURA JAKOŚCIOWEGO OTWIERANIA MODALA (DEDYKOWANA I BEZPOŚREDNIA)
//      */
//     const openCitiesModal = (e) => {
//         if (e) e.preventDefault();
//         console.log("🔓 [CitiesModal] Wywołano otwarcie modala przez element uruchamiający.");

//         modal.classList.remove('invisible', 'pointer-events-none');
//         scrollContainer.scrollTop = 0;

//         loadModalCitiesData();

//         gsap.killTweensOf([modalBackdrop, modalWindow]);

//         // Animacja wejścia modala w stylu macOS
//         gsap.timeline()
//             .to(modal, { opacity: 1, duration: 0.1 })
//             .fromTo(modalBackdrop,
//                 { backdropFilter: "blur(0px)", webkitBackdropFilter: "blur(0px)", backgroundColor: "rgba(0,0,0,0)" },
//                 { backdropFilter: "blur(25px)", webkitBackdropFilter: "blur(25px)", backgroundColor: "rgba(10,16,32,0.2)", duration: 0.6, ease: "power3.out" }
//             )
//             .fromTo(modalWindow,
//                 { y: -30, scale: 0.95, opacity: 0 },
//                 { y: 0, scale: 1, opacity: 1, duration: 0.5, ease: "cubic-bezier(0.16, 1, 0.3, 1)" },
//                 0.05
//             );
//     };

//     // 1. Główny i najważniejszy punkt wejścia: Bezpośrednie podpięcie pod obiekt #show-all
//     if (showAllSpan) {
//         showAllSpan.style.cursor = 'pointer';
//         showAllSpan.addEventListener('click', openCitiesModal);
//         console.log("✅ [CitiesModal] Listener kliknięcia został poprawnie zbindowany bezpośrednio z elementem #show-all.");
//     } else {
//         console.warn("⚠️ [CitiesModal] Nie znaleziono elementu #show-all w aktualnym pliku HTML podczas mapowania bezpośredniego.");
//     }

//     // 2. Fallback na wypadek kliknięcia w sekcji deszczu lub innych elementów dynamicznych
//     document.addEventListener('click', (e) => {
//         if (!e.target) return;
//         const isSecondaryTrigger = e.target.closest('.chance-of-rain span:last-child') ||
//             (e.target.textContent && e.target.textContent.trim() === 'Show All' && e.target.id !== 'show-all');
//         if (isSecondaryTrigger) {
//             openCitiesModal(e);
//         }
//     });

//     /**
//      * PROCEDURA ZAMYKANIE MODALA
//      */
//     const closeCitiesModal = () => {
//         gsap.killTweensOf([modalBackdrop, modalWindow]);
//         killScrollEngine();

//         gsap.timeline({
//             onComplete: () => {
//                 modal.classList.add('invisible', 'pointer-events-none');
//                 citiesListContainer.innerHTML = '';
//             }
//         })
//             .to(modalWindow, { y: 20, scale: 0.97, opacity: 0, duration: 0.35, ease: "power2.inOut" })
//             .to(modalBackdrop, { backdropFilter: "blur(0px)", webkitBackdropFilter: "blur(0px)", backgroundColor: "rgba(0,0,0,0)", duration: 0.3 }, 0.05)
//             .to(modal, { opacity: 0, duration: 0.1 }, "-=0.1");
//     };

//     if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeCitiesModal(); });
//     if (modalBackdrop) modalBackdrop.addEventListener('click', closeCitiesModal);
//     document.addEventListener('keydown', (e) => {
//         if (e.key === 'Escape' && !modal.classList.contains('invisible')) closeCitiesModal();
//     });
// }
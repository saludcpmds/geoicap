/**
 * Panel de Gestión — Red de Centros del Interior
 * Dirección de Asistencia y Tratamiento - MDS Corrientes
 * Datos en vivo desde Google Sheets vía Apps Script
 */

const API_URL = 'https://script.google.com/macros/s/AKfycbw7nrLrUMk8bEXOL-ejaBuZiug4pP3shjDKUFpC1qml0kvYFFbP4konyV1UhOFTm8rJ2g/exec';

let map = null;
let markersLayer = null;
let regionesLayer = null;
let deptosLayer = null;
let hospitalesLayer = null;
let centrosVisibles = [];
let regionesVisibles = true;
let deptosVisibles = false;
let hospitalesVisibles = false;

// Normaliza clave de localidad para conteo y filtros consistentes
function claveLocalidad(loc) {
  return String(loc || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// Etiqueta visible del centro (si hay más de un centro en la misma localidad, aclara el centro/lugar)
function etiquetaCentro(centro, todosLosCentros = []) {
  const loc = (centro.localidad || '').trim();
  const mismoLoc = todosLosCentros.filter(c => claveLocalidad(c.localidad) === claveLocalidad(loc));
  if (mismoLoc.length > 1 && centro.nombre && claveLocalidad(centro.nombre) !== claveLocalidad(loc)) {
    return `${loc} — ${centro.nombre}`;
  }
  return loc || centro.nombre || 'Centro ICAP';
}

// ===================== INIT =====================
document.addEventListener('DOMContentLoaded', async () => {
  mostrarEstadoCarga(true);
  try {
    await cargarDatosDesdeAPI();
  } catch (err) {
    console.error(err);
    if (typeof CENTROS_DATA !== 'undefined') {
      window.CENTROS = JSON.parse(JSON.stringify(CENTROS_DATA));
      console.warn('Usando datos locales de respaldo');
    } else {
      window.CENTROS = [];
      alert('No se pudieron cargar los datos desde la planilla. Verificá la conexión o la implementación del Apps Script.');
    }
  }
  mostrarEstadoCarga(false);
  initMap();
  poblarFiltros(window.CENTROS || []);
  actualizarKPIsGlobales(window.CENTROS || []);
  aplicarFiltros();
  bindEventos();
});

function mostrarEstadoCarga(show) {
  let el = document.getElementById('estadoCarga');
  if (!el) {
    el = document.createElement('div');
    el.id = 'estadoCarga';
    el.className = 'fixed top-4 right-4 z-[9999] bg-sky-600 text-white text-sm font-bold px-4 py-2 rounded-xl shadow-lg';
    el.textContent = 'Cargando datos de la planilla…';
    document.body.appendChild(el);
  }
  el.style.display = show ? 'block' : 'none';
}

// ===================== API =====================
async function cargarDatosDesdeAPI() {
  const res = await fetch(API_URL, { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Error en API');
  window.CENTROS = json.centros || [];
  return window.CENTROS;
}

async function enviarAltaAPI(payload) {
  const res = await fetch(API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'add', ...payload })
  });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Error al guardar');
  return json;
}

// ===================== MAPA =====================
function getZoomProvincia() {
  return window.innerWidth < 640 ? 6 : 7;
}

function initMap() {
  map = L.map('map', { center: [-28.5, -57.8], zoom: getZoomProvincia(), zoomControl: true });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap | MDS Corrientes', maxZoom: 18
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  hospitalesLayer = L.layerGroup();
  cargarCapaRegiones();
  cargarCapaDepartamentos();
  cargarCapaHospitales();

  setTimeout(() => map?.invalidateSize(), 200);
  window.addEventListener('resize', () => map?.invalidateSize());
}

async function cargarCapaRegiones() {
  try {
    const res = await fetch('regiones_sanitarias.json');
    if (!res.ok) return;
    const geojson = await res.json();
    regionesLayer = L.geoJSON(geojson, {
      style: { color: '#0ea5e9', weight: 2, opacity: 0.7, fillOpacity: 0.05, dashArray: '4 4' }
    });
    if (regionesVisibles) regionesLayer.addTo(map);
  } catch (e) { /* opcional */ }
}

async function cargarCapaDepartamentos() {
  try {
    const res = await fetch('corrientes.json');
    if (!res.ok) return;
    const geojson = await res.json();
    deptosLayer = L.geoJSON(geojson, {
      style: { color: '#64748b', weight: 1, opacity: 0.5, fillOpacity: 0.03 },
      onEachFeature: (f, layer) => {
        const name = f.properties?.nam || f.properties?.fna || '';
        if (name) layer.bindTooltip(name, { permanent: false, direction: 'center', className: 'region-label' });
      }
    });
  } catch (e) { /* opcional */ }
}

// ===================== HOSPITALES DE REFERENCIA =====================
function cargarCapaHospitales() {
  if (!hospitalesLayer) return;
  hospitalesLayer.clearLayers();

  // Icono secundario: más chico que los ICAP para no competir visualmente
  const iconHospital = L.icon({
    iconUrl: 'hospi.png',
    iconSize: [26, 32],
    iconAnchor: [13, 32],
    popupAnchor: [0, -28]
  });

  const data = (typeof HOSPITALES_DATA !== 'undefined') ? HOSPITALES_DATA : [];
  data.forEach(h => {
    if (h.lat == null || h.lng == null) return;
    // zIndexOffset bajo: quedan detrás de los pines ICAP
    const marker = L.marker([h.lat, h.lng], {
      icon: iconHospital,
      zIndexOffset: 100,
      opacity: 0.92
    });
    const telDisplay = h.telefono ? String(h.telefono).replace(/\s/g, '') : '';
    const telHref = telDisplay ? `tel:${telDisplay}` : '';
    marker.bindPopup(`
      <div style="min-width:220px;">
        <div style="font-size:0.68rem;font-weight:700;color:#dc2626;text-transform:uppercase;letter-spacing:0.03em;">Hospital de Referencia ICAP</div>
        <div style="font-size:1.05rem;font-weight:800;color:#0f172a;margin:4px 0 8px;line-height:1.25;">${h.nombre || '—'}</div>
        <div style="font-size:0.8rem;color:#475569;margin-bottom:4px;">
          <strong style="color:#334155;">Localidad:</strong> ${h.localidad || '—'}
        </div>
        <div style="font-size:0.8rem;color:#475569;margin-bottom:4px;">
          <strong style="color:#334155;">Dirección:</strong> ${h.direccion || '—'}
        </div>
        <div style="font-size:0.8rem;color:#475569;margin-bottom:8px;">
          <strong style="color:#334155;">Teléfono:</strong>
          ${telHref ? `<a href="${telHref}" style="color:#0ea5e9;font-weight:600;text-decoration:none;">${telDisplay}</a>` : '—'}
        </div>
        <div style="border-top:1px solid #e2e8f0;padding-top:6px;font-size:0.72rem;color:#64748b;">
          Red de derivación · MDS Corrientes
        </div>
      </div>`);
    hospitalesLayer.addLayer(marker);
  });
}

/** Atenúa o restaura los pines ICAP según si la capa Hospitales está activa */
function aplicarEstiloCapasICAP() {
  if (!markersLayer) return;
  const opacidad = hospitalesVisibles ? 0.42 : 1;
  markersLayer.eachLayer(layer => {
    if (layer.setOpacity) layer.setOpacity(opacidad);
  });
}

// ===================== KPIs GLOBALES (FIJOS) =====================
function actualizarKPIsGlobales(centros) {
  const totalCentros = centros.length;
  const localidadesUnicas = new Set(
    centros
      .map(c => (c.localidad || '').trim())
      .filter(Boolean)
      .map(l => claveLocalidad(l))
  ).size;

  const totalProf = centros.reduce((s, c) => s + (c.profesionales || 0), 0);
  const totalHoras = centros.reduce((s, c) => s + (c.horas || 0), 0);
  const criticos = centros.filter(c => c.estado === 'critico').length;
  const parciales = centros.filter(c => c.estado === 'parcial').length;
  const promedio = totalCentros > 0 ? (totalProf / totalCentros).toFixed(1) : '0';
  const horasProm = totalCentros > 0 ? Math.round(totalHoras / totalCentros) : 0;

  setText('kpiCentros', totalCentros);
  setText('kpiLocalidades', localidadesUnicas);
  setText('kpiPrestaciones', totalProf);
  setText('kpiPromedio', promedio);
  setText('kpiHoras', totalHoras.toLocaleString('es-AR'));
  setText('kpiHorasProm', horasProm);
  setText('kpiBrechas', criticos);
  setText('kpiParciales', parciales);
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

// ===================== FILTROS =====================
function poblarFiltros(data) {
  const selLoc = document.getElementById('filtroLocalidad');
  const selEsp = document.getElementById('filtroEspecialidad');
  if (!selLoc || !selEsp) return;
  while (selLoc.options.length > 1) selLoc.remove(1);
  while (selEsp.options.length > 1) selEsp.remove(1);

  const mapaLoc = new Map();
  data.forEach(c => {
    const raw = (c.localidad || '').trim();
    if (!raw) return;
    const key = claveLocalidad(raw);
    if (!mapaLoc.has(key)) mapaLoc.set(key, raw);
  });
  [...mapaLoc.values()].sort((a, b) => a.localeCompare(b, 'es')).forEach(loc => {
    const opt = document.createElement('option');
    opt.value = loc;
    opt.textContent = loc;
    selLoc.appendChild(opt);
  });

  const profesiones = new Set();
  data.forEach(c => (c.staff || []).forEach(p => {
    if (p.profesion && p.profesion !== '-' && p.profesion !== '--------------') profesiones.add(p.profesion.trim());
  }));
  [...profesiones].sort((a, b) => a.localeCompare(b, 'es')).forEach(prof => {
    const opt = document.createElement('option');
    opt.value = prof;
    opt.textContent = prof;
    selEsp.appendChild(opt);
  });
}

function aplicarFiltros() {
  const data = window.CENTROS || [];
  const q = (document.getElementById('filtroBusqueda')?.value || '').trim().toLowerCase();
  const loc = document.getElementById('filtroLocalidad')?.value || '';
  const reg = document.getElementById('filtroRegion')?.value || '';
  const esp = document.getElementById('filtroEspecialidad')?.value || '';

  centrosVisibles = data.filter(c => {
    if (loc && claveLocalidad(c.localidad) !== claveLocalidad(loc)) return false;
    if (reg && c.region !== reg) return false;
    if (esp && !(c.staff || []).some(p => p.profesion === esp)) return false;
    if (q) {
      const matchC =
        (c.localidad || '').toLowerCase().includes(q) ||
        (c.nombre || '').toLowerCase().includes(q);
      const matchP = (c.staff || []).some(p =>
        (p.nombre || '').toLowerCase().includes(q) ||
        (p.profesion || '').toLowerCase().includes(q) ||
        (p.actividad || '').toLowerCase().includes(q)
      );
      if (!matchC && !matchP) return false;
    }
    return true;
  });

  setText('contadorCentros', `${centrosVisibles.length} centro${centrosVisibles.length !== 1 ? 's' : ''}`);
  renderListaCentros(centrosVisibles);
  renderMarcadores(centrosVisibles);
}

// ===================== LISTA =====================
function renderListaCentros(centros) {
  const cont = document.getElementById('listaCentros');
  if (!cont) return;
  cont.innerHTML = '';
  if (!centros.length) {
    cont.innerHTML = '<p class="text-center text-slate-400 text-sm py-8">No hay centros con los filtros seleccionados.</p>';
    return;
  }
  const todos = window.CENTROS || [];
  const orden = { critico: 0, parcial: 1, completo: 2 };
  const sorted = [...centros].sort((a, b) => (orden[a.estado] ?? 3) - (orden[b.estado] ?? 3));

  sorted.forEach(c => {
    const badgeClass = c.estado === 'completo' ? 'badge-completo' : c.estado === 'parcial' ? 'badge-parcial' : 'badge-critico';
    const badgeText = c.estado === 'completo' ? 'Equipo Completo' : c.estado === 'parcial' ? 'Cobertura Parcial' : 'Brecha Crítica';
    const colorDot = c.estado === 'completo' ? 'bg-emerald-500' : c.estado === 'parcial' ? 'bg-amber-400' : 'bg-rose-500';
    const titulo = etiquetaCentro(c, todos);

    const card = document.createElement('div');
    card.className = 'rounded-xl border border-slate-200 bg-slate-50/50 p-3 cursor-pointer hover:border-sky-400 hover:bg-white transition';
    card.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full ${colorDot} flex-shrink-0"></span>
            <p class="font-bold text-sm text-slate-900 truncate">${titulo}</p>
          </div>
          <p class="text-xs text-slate-500 mt-0.5 truncate">${c.nombre || ''}</p>
          <div class="flex flex-wrap gap-1.5 mt-2">
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded ${badgeClass}">${badgeText}</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${c.profesionales} prof.</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${c.horas} hs</span>
            ${c.region ? `<span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">Reg. ${c.region}</span>` : ''}
          </div>
        </div>
      </div>`;
    card.addEventListener('click', () => {
      // Desde la lista: centra el mapa en el centro y carga el detalle SIN bajar la página
      seleccionarCentro(c, { scroll: false });
      if (c.lat && c.lng && map) {
        map.invalidateSize();
        map.flyTo([c.lat, c.lng], 12, { duration: 0.8 });
      }
    });
    cont.appendChild(card);
  });
}

// ===================== MARCADORES =====================
function renderMarcadores(centros) {
  if (!markersLayer) return;
  markersLayer.clearLayers();
  const todos = window.CENTROS || [];
  // ICAP: tamaño prioritario y z-index alto (siempre por encima de hospitales)
  const iconSalud = L.icon({
    iconUrl: '3304549.png', iconSize: [38, 38], iconAnchor: [19, 38], popupAnchor: [0, -34]
  });

  centros.forEach(c => {
    if (!c.lat || !c.lng) return;
    const marker = L.marker([c.lat, c.lng], {
      icon: iconSalud,
      zIndexOffset: 1000,
      opacity: hospitalesVisibles ? 0.42 : 1
    });
    const titulo = etiquetaCentro(c, todos);
    const staffPreview = (c.staff || []).slice(0, 5).map(p =>
      `<div style="font-size:0.75rem;margin-top:2px;">• ${p.nombre} <span style="color:#64748b;">(${p.profesion})</span></div>`
    ).join('');
    const more = (c.staff || []).length > 5 ? `<div style="font-size:0.72rem;color:#64748b;margin-top:4px;">+ ${c.staff.length - 5} más...</div>` : '';

    marker.bindPopup(`
      <div style="min-width:210px;">
        <div style="font-size:0.7rem;font-weight:700;color:#0ea5e9;text-transform:uppercase;">Centro ICAP · ${c.localidad || ''}</div>
        <div style="font-size:1.05rem;font-weight:800;color:#0f172a;margin:2px 0 6px;">${titulo}</div>
        <div style="font-size:0.78rem;color:#475569;margin-bottom:6px;">${c.nombre || ''}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <span style="font-size:0.7rem;font-weight:700;padding:2px 6px;border-radius:4px;background:${c.estado==='completo'?'#dcfce7':c.estado==='parcial'?'#fef3c7':'#fee2e2'};color:${c.estado==='completo'?'#166534':c.estado==='parcial'?'#92400e':'#991b1b'};">
            ${c.estado==='completo'?'Equipo Completo':c.estado==='parcial'?'Cobertura Parcial':'Brecha Crítica'}
          </span>
          <span style="font-size:0.7rem;font-weight:600;padding:2px 6px;border-radius:4px;background:#e2e8f0;color:#334155;">${c.profesionales} prof.</span>
          <span style="font-size:0.7rem;font-weight:600;padding:2px 6px;border-radius:4px;background:#e2e8f0;color:#334155;">${c.horas} hs/sem</span>
        </div>
        <div style="border-top:1px solid #e2e8f0;padding-top:6px;">
          <div style="font-size:0.72rem;font-weight:700;color:#334155;margin-bottom:2px;">Equipo:</div>
          ${staffPreview}${more}
        </div>
        <button onclick="seleccionarCentroPorId('${c.id}')"
          style="margin-top:10px;width:100%;background:#0ea5e9;color:#fff;border:none;padding:7px;border-radius:6px;font-weight:700;font-size:0.78rem;cursor:pointer;">
          Ver detalle completo
        </button>
      </div>`);
    // Solo abre el popup de Leaflet. NO llama a seleccionarCentro:
    // evita scroll de página y movimiento brusco del mapa al tocar el pin.
    markersLayer.addLayer(marker);
  });
}

// ===================== DETALLE =====================
/**
 * Carga la tabla de detalle del centro.
 * @param {object} c - centro
 * @param {{ scroll?: boolean }} opts - scroll:true fuerza bajar al bloque de detalle (desactivado por defecto)
 */
function seleccionarCentro(c, opts = {}) {
  const sec = document.getElementById('detalleCentro');
  if (!sec) return;
  const { scroll = false } = opts;

  sec.classList.remove('hidden');
  setText('detalleTitulo', etiquetaCentro(c, window.CENTROS || []));
  setText('detalleSubtitulo', `${c.nombre || ''} · ${c.profesionales} profesionales · ${c.horas} hs/semana · Región ${c.region || '—'}`);
  const tbody = document.getElementById('tablaProfesionales');
  tbody.innerHTML = '';
  (c.staff || []).forEach(p => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50';
    tr.innerHTML = `
      <td class="px-3 py-2.5 font-medium text-slate-900">${p.nombre}</td>
      <td class="px-3 py-2.5 text-slate-700">${p.profesion}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs max-w-xs truncate" title="${p.actividad || ''}">${p.actividad || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.dias || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.horario || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.dependencia || '—'}</td>`;
    tbody.appendChild(tr);
  });

  // Solo scrollea si se pide explícitamente (por defecto no, para no perder la vista del mapa)
  if (scroll) {
    sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function seleccionarCentroPorId(id) {
  const c = (window.CENTROS || []).find(x => x.id === id);
  // Desde el botón del popup: carga el detalle sin saltar la página
  if (c) seleccionarCentro(c, { scroll: false });
}
window.seleccionarCentroPorId = seleccionarCentroPorId;

// ===================== ALTA =====================
function estimarHorasSimple(horario, dias) {
  if (!horario) return 8;
  const h = String(horario).toLowerCase();
  const m = h.match(/(\d+)\s*hs?\s*semanales?/);
  if (m) return parseInt(m[1], 10);
  const rangos = [...h.matchAll(/(\d{1,2})[:\.](\d{2})?\s*a\s*(\d{1,2})[:\.](\d{2})?/g)];
  let horasDia = 0;
  rangos.forEach(r => {
    let h1 = parseInt(r[1], 10), h2 = parseInt(r[3], 10);
    if (h2 < h1) h2 += 12;
    horasDia += Math.max(0, h2 - h1);
  });
  if (horasDia === 0) return 8;
  const d = String(dias || '').toLowerCase();
  let nDias = 3;
  if (d.includes('lunes a viernes')) nDias = 5;
  else if (d.includes('lunes a jueves')) nDias = 4;
  else {
    const names = ['lunes','martes','miercoles','miércoles','jueves','viernes'];
    nDias = names.filter(n => d.includes(n)).length || 3;
  }
  return horasDia * nDias;
}

function recalcularEstado(n) {
  if (n >= 8) return 'completo';
  if (n >= 4) return 'parcial';
  return 'critico';
}

async function guardarAlta(e) {
  e.preventDefault();
  const localidad = document.getElementById('altaLocalidad').value.trim();
  const nombre = document.getElementById('altaNombre').value.trim();
  const profesion = document.getElementById('altaProfesion').value.trim();
  if (!localidad || !nombre || !profesion) return;

  const lugarIngresado = document.getElementById('altaLugar').value.trim();
  const latVal = parseFloat(document.getElementById('altaLat').value);
  const lngVal = parseFloat(document.getElementById('altaLng').value);
  const lat = Number.isFinite(latVal) ? latVal : null;
  const lng = Number.isFinite(lngVal) ? lngVal : null;

  const payload = {
    localidad,
    nombre,
    profesion,
    actividad: document.getElementById('altaActividad').value.trim(),
    dias: document.getElementById('altaDias').value.trim(),
    horario: document.getElementById('altaHorario').value.trim(),
    dependencia: document.getElementById('altaDependencia').value.trim(),
    lugar: lugarIngresado || ('Centro ICAP ' + localidad),
    lat,
    lng,
    region: document.getElementById('altaRegion').value
  };

  const btn = e.target.querySelector('button[type="submit"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }

  try {
    await enviarAltaAPI(payload);

    const horas = estimarHorasSimple(payload.horario, payload.dias);
    const staffItem = {
      nombre: payload.nombre,
      profesion: payload.profesion,
      actividad: payload.actividad,
      dias: payload.dias,
      horario: payload.horario,
      dependencia: payload.dependencia
    };

    // Busca centro por localidad + coordenadas (si hay) o por localidad + lugar
    let centro = (window.CENTROS || []).find(c => {
      if (claveLocalidad(c.localidad) !== claveLocalidad(localidad)) return false;
      if (lat != null && lng != null && c.lat != null && c.lng != null) {
        return Math.abs(c.lat - lat) < 0.0005 && Math.abs(c.lng - lng) < 0.0005;
      }
      if (lugarIngresado && c.nombre) {
        return claveLocalidad(c.nombre) === claveLocalidad(lugarIngresado);
      }
      return true;
    });

    if (centro) {
      centro.staff.push(staffItem);
      centro.profesionales = centro.staff.length;
      centro.horas += horas;
      centro.estado = recalcularEstado(centro.profesionales);
      if (lat != null && lng != null) { centro.lat = lat; centro.lng = lng; }
      if (payload.region) centro.region = payload.region;
    } else {
      const slugBase = claveLocalidad(`${localidad}-${lugarIngresado || (lat && lng ? `${lat}-${lng}` : 'nuevo')}`)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      centro = {
        id: slugBase || ('centro-' + Date.now()),
        localidad,
        nombre: payload.lugar,
        lat,
        lng,
        region: payload.region || '',
        profesionales: 1,
        horas,
        estado: recalcularEstado(1),
        staff: [staffItem]
      };
      window.CENTROS.push(centro);
    }

    cerrarModal('modalAlta');
    document.getElementById('formAlta').reset();
    actualizarKPIsGlobales(window.CENTROS);
    poblarFiltros(window.CENTROS);
    aplicarFiltros();
    alert('Registro guardado en la planilla correctamente.');
  } catch (err) {
    console.error(err);
    alert('Error al guardar en la planilla: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar'; }
  }
}

// ===================== EXPORT EXCEL (.xlsx) =====================
function exportarExcel() {
  if (typeof XLSX === 'undefined') {
    alert('No se pudo cargar la librería de exportación a Excel. Verificá tu conexión a internet.');
    return;
  }

  const centros = window.CENTROS || [];
  const filas = [];

  centros.forEach(c => {
    const coords = (c.lat != null && c.lng != null) ? `${c.lat}, ${c.lng}` : '';
    const staff = c.staff || [];
    if (!staff.length) {
      filas.push({
        'APELLIDOS Y NOMBRES': '',
        'PROFESION': '',
        'ACTIVIDAD': '',
        'DIAS': '',
        'HORARIO': '',
        'DEPENDENCIA': '',
        'LOCALIDAD': c.localidad || '',
        'REGION': c.region || '',
        'COORDENADAS': coords,
        'LUGAR': c.nombre || ''
      });
      return;
    }

    staff.forEach(p => {
      filas.push({
        'APELLIDOS Y NOMBRES': p.nombre || '',
        'PROFESION': p.profesion || '',
        'ACTIVIDAD': p.actividad || '',
        'DIAS': p.dias || '',
        'HORARIO': p.horario || '',
        'DEPENDENCIA': p.dependencia || '',
        'LOCALIDAD': c.localidad || '',
        'REGION': c.region || '',
        'COORDENADAS': coords,
        'LUGAR': c.nombre || ''
      });
    });
  });

  const worksheet = XLSX.utils.json_to_sheet(filas);
  worksheet['!cols'] = [
    { wch: 28 }, { wch: 28 }, { wch: 45 }, { wch: 24 }, { wch: 28 },
    { wch: 20 }, { wch: 20 }, { wch: 10 }, { wch: 22 }, { wch: 26 }
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Centros ICAP');

  const fecha = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `Centros_ICAP_Corrientes_${fecha}.xlsx`);
}

// ===================== MODALES =====================
function abrirModal(id) { document.getElementById(id)?.classList.add('active'); }
function cerrarModal(id) { document.getElementById(id)?.classList.remove('active'); }

// ===================== EVENTOS =====================
function bindEventos() {
  ['filtroBusqueda','filtroLocalidad','filtroRegion','filtroEspecialidad'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const evt = id === 'filtroBusqueda' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      if (id === 'filtroBusqueda') {
        clearTimeout(window._searchTimer);
        window._searchTimer = setTimeout(aplicarFiltros, 220);
      } else aplicarFiltros();
    });
  });

  document.getElementById('btnLimpiarFiltros')?.addEventListener('click', () => {
    document.getElementById('filtroBusqueda').value = '';
    document.getElementById('filtroLocalidad').value = '';
    document.getElementById('filtroRegion').value = '';
    document.getElementById('filtroEspecialidad').value = '';
    aplicarFiltros();
  });

  document.getElementById('btnCerrarDetalle')?.addEventListener('click', () => {
    document.getElementById('detalleCentro')?.classList.add('hidden');
  });

  document.getElementById('btnVerTodo')?.addEventListener('click', () => {
    if (!map) return;
    map.invalidateSize();
    map.flyTo([-28.5, -57.8], getZoomProvincia(), { duration: 0.9 });
  });

  document.getElementById('btnToggleRegiones')?.addEventListener('click', () => {
    regionesVisibles = !regionesVisibles;
    if (regionesLayer) {
      if (regionesVisibles) map.addLayer(regionesLayer);
      else map.removeLayer(regionesLayer);
    }
    const btn = document.getElementById('btnToggleRegiones');
    if (btn) btn.classList.toggle('layer-active', regionesVisibles);
  });

  document.getElementById('btnToggleDeptos')?.addEventListener('click', () => {
    deptosVisibles = !deptosVisibles;
    if (deptosLayer) {
      if (deptosVisibles) map.addLayer(deptosLayer);
      else map.removeLayer(deptosLayer);
    }
    const btn = document.getElementById('btnToggleDeptos');
    if (btn) btn.classList.toggle('layer-active', deptosVisibles);
  });

  document.getElementById('btnToggleHospitales')?.addEventListener('click', () => {
    hospitalesVisibles = !hospitalesVisibles;
    if (hospitalesLayer) {
      if (hospitalesVisibles) map.addLayer(hospitalesLayer);
      else map.removeLayer(hospitalesLayer);
    }
    // Al activar hospitales, atenúa ICAP para que la red de referencia se lea limpia
    aplicarEstiloCapasICAP();
    const btn = document.getElementById('btnToggleHospitales');
    if (btn) btn.classList.toggle('layer-active', hospitalesVisibles);
  });

  // Estado inicial visual de botones de capa
  document.getElementById('btnToggleRegiones')?.classList.toggle('layer-active', regionesVisibles);
  document.getElementById('btnToggleDeptos')?.classList.toggle('layer-active', deptosVisibles);
  document.getElementById('btnToggleHospitales')?.classList.toggle('layer-active', hospitalesVisibles);

  document.getElementById('btnAlta')?.addEventListener('click', () => abrirModal('modalAlta'));
  document.getElementById('btnCerrarAlta')?.addEventListener('click', () => cerrarModal('modalAlta'));
  document.getElementById('btnCancelarAlta')?.addEventListener('click', () => cerrarModal('modalAlta'));
  document.getElementById('formAlta')?.addEventListener('submit', guardarAlta);

  document.getElementById('btnExportExcel')?.addEventListener('click', exportarExcel);

  const btnRefresh = document.getElementById('btnRefresh');
  if (btnRefresh) {
    btnRefresh.addEventListener('click', async () => {
      mostrarEstadoCarga(true);
      try {
        await cargarDatosDesdeAPI();
        actualizarKPIsGlobales(window.CENTROS);
        poblarFiltros(window.CENTROS);
        aplicarFiltros();
      } catch (err) {
        alert('Error al refrescar: ' + err.message);
      }
      mostrarEstadoCarga(false);
    });
  }
}

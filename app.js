/**
 * Tablero de Control y Mapeo Territorial — Red de Centros del Interior
 * Dirección de Asistencia y Tratamiento - MDS Corrientes
 * Datos: Centros ICAP_Unificado_AppSheet.xlsx
 */

// ===================== DATOS =====================
// Se carga desde centros_data.js (generado desde el Excel)

// Fallback si no se carga el archivo externo
const CENTROS_FALLBACK = [];

// ===================== ESTADO =====================
let map = null;
let markersLayer = null;
let regionesLayer = null;
let deptosLayer = null;
let centrosVisibles = [];
let regionesVisibles = true;
let deptosVisibles = false;

// ===================== INICIALIZACIÓN =====================
document.addEventListener('DOMContentLoaded', () => {
  const data = (typeof CENTROS_DATA !== 'undefined') ? CENTROS_DATA : CENTROS_FALLBACK;
  window.CENTROS = data;

  initMap();
  poblarFiltros(data);
  aplicarFiltros();
  bindEventos();
});

// ===================== MAPA =====================
function initMap() {
  map = L.map('map', {
    center: [-28.5, -57.8],
    zoom: 7,
    zoomControl: true
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap | MDS Corrientes',
    maxZoom: 18
  }).addTo(map);

  markersLayer = L.layerGroup().addTo(map);

  // Cargar capas GeoJSON
  cargarCapaRegiones();
  cargarCapaDepartamentos();
}

async function cargarCapaRegiones() {
  try {
    const res = await fetch('regiones_sanitarias.json');
    if (!res.ok) return;
    const geojson = await res.json();
    regionesLayer = L.geoJSON(geojson, {
      style: {
        color: '#0ea5e9',
        weight: 2,
        opacity: 0.7,
        fillOpacity: 0.05,
        dashArray: '4 4'
      }
    });
    if (regionesVisibles) regionesLayer.addTo(map);
  } catch (e) {
    console.warn('No se pudo cargar regiones_sanitarias.json', e);
  }
}

async function cargarCapaDepartamentos() {
  try {
    const res = await fetch('corrientes.json');
    if (!res.ok) return;
    const geojson = await res.json();
    deptosLayer = L.geoJSON(geojson, {
      style: {
        color: '#64748b',
        weight: 1,
        opacity: 0.5,
        fillOpacity: 0.03
      },
      onEachFeature: (feature, layer) => {
        const name = feature.properties?.nam || feature.properties?.fna || '';
        if (name) {
          layer.bindTooltip(name, { permanent: false, direction: 'center', className: 'region-label' });
        }
      }
    });
    // No se agrega por defecto
  } catch (e) {
    console.warn('No se pudo cargar corrientes.json', e);
  }
}

// ===================== FILTROS =====================
function poblarFiltros(data) {
  const selLoc = document.getElementById('filtroLocalidad');
  const selEsp = document.getElementById('filtroEspecialidad');

  // Localidades
  const localidades = [...new Set(data.map(c => c.localidad))].sort();
  localidades.forEach(loc => {
    const opt = document.createElement('option');
    opt.value = loc;
    opt.textContent = loc;
    selLoc.appendChild(opt);
  });

  // Especialidades / Profesiones
  const profesiones = new Set();
  data.forEach(c => {
    c.staff.forEach(p => {
      if (p.profesion && p.profesion !== '-' && p.profesion !== '--------------') {
        profesiones.add(p.profesion.trim());
      }
    });
  });
  [...profesiones].sort().forEach(prof => {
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
    // Localidad
    if (loc && c.localidad !== loc) return false;
    // Región
    if (reg && c.region !== reg) return false;
    // Especialidad
    if (esp) {
      const tieneEsp = c.staff.some(p => p.profesion === esp);
      if (!tieneEsp) return false;
    }
    // Búsqueda libre
    if (q) {
      const matchCentro = c.localidad.toLowerCase().includes(q) ||
                          c.nombre.toLowerCase().includes(q);
      const matchProf = c.staff.some(p =>
        p.nombre.toLowerCase().includes(q) ||
        p.profesion.toLowerCase().includes(q) ||
        (p.actividad || '').toLowerCase().includes(q)
      );
      if (!matchCentro && !matchProf) return false;
    }
    return true;
  });

  actualizarKPIs(centrosVisibles);
  renderListaCentros(centrosVisibles);
  renderMarcadores(centrosVisibles);
}

function actualizarKPIs(centros) {
  const totalCentros = centros.length;
  const totalProf = centros.reduce((s, c) => s + c.profesionales, 0);
  const totalHoras = centros.reduce((s, c) => s + c.horas, 0);
  const criticos = centros.filter(c => c.estado === 'critico').length;
  const parciales = centros.filter(c => c.estado === 'parcial').length;
  const promedio = totalCentros > 0 ? (totalProf / totalCentros).toFixed(1) : 0;
  const horasProm = totalCentros > 0 ? Math.round(totalHoras / totalCentros) : 0;

  document.getElementById('kpiCentros').textContent = totalCentros;
  document.getElementById('kpiLocalidades').textContent = totalCentros;
  document.getElementById('kpiPrestaciones').textContent = totalProf;
  document.getElementById('kpiPromedio').textContent = promedio;
  document.getElementById('kpiHoras').textContent = totalHoras.toLocaleString('es-AR');
  document.getElementById('kpiHorasProm').textContent = horasProm;
  document.getElementById('kpiBrechas').textContent = criticos;
  document.getElementById('kpiParciales').textContent = parciales;
  document.getElementById('contadorCentros').textContent = `${totalCentros} centro${totalCentros !== 1 ? 's' : ''}`;
}

// ===================== LISTA DE CENTROS =====================
function renderListaCentros(centros) {
  const cont = document.getElementById('listaCentros');
  cont.innerHTML = '';

  if (!centros.length) {
    cont.innerHTML = '<p class="text-center text-slate-400 text-sm py-8">No hay centros con los filtros seleccionados.</p>';
    return;
  }

  // Ordenar: críticos primero, luego parciales, luego completos
  const orden = { critico: 0, parcial: 1, completo: 2 };
  const sorted = [...centros].sort((a, b) => (orden[a.estado] ?? 3) - (orden[b.estado] ?? 3));

  sorted.forEach(c => {
    const badgeClass = c.estado === 'completo' ? 'badge-completo' :
                       c.estado === 'parcial' ? 'badge-parcial' : 'badge-critico';
    const badgeText = c.estado === 'completo' ? 'Equipo Completo' :
                      c.estado === 'parcial' ? 'Cobertura Parcial' : 'Brecha Crítica';
    const colorDot = c.estado === 'completo' ? 'bg-emerald-500' :
                     c.estado === 'parcial' ? 'bg-amber-400' : 'bg-rose-500';

    const card = document.createElement('div');
    card.className = 'rounded-xl border border-slate-200 bg-slate-50/50 p-3 cursor-pointer hover:border-sky-400 hover:bg-white transition';
    card.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full ${colorDot} flex-shrink-0"></span>
            <p class="font-bold text-sm text-slate-900 truncate">${c.localidad}</p>
          </div>
          <p class="text-xs text-slate-500 mt-0.5 truncate">${c.nombre}</p>
          <div class="flex flex-wrap gap-1.5 mt-2">
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded ${badgeClass}">${badgeText}</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${c.profesionales} prof.</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${c.horas} hs</span>
            ${c.region ? `<span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">Reg. ${c.region}</span>` : ''}
          </div>
        </div>
      </div>
    `;
    card.addEventListener('click', () => {
      seleccionarCentro(c);
      if (c.lat && c.lng) {
        map.flyTo([c.lat, c.lng], 12, { duration: 0.8 });
      }
    });
    cont.appendChild(card);
  });
}

// ===================== MARCADORES =====================
function renderMarcadores(centros) {
  markersLayer.clearLayers();

  const iconSalud = L.icon({
    iconUrl: '3304549.png',
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -32]
  });

  centros.forEach(c => {
    if (!c.lat || !c.lng) return;

    const colorBorder = c.estado === 'completo' ? '#22c55e' :
                        c.estado === 'parcial' ? '#f59e0b' : '#ef4444';

    const marker = L.marker([c.lat, c.lng], { icon: iconSalud });
    
    const staffPreview = c.staff.slice(0, 5).map(p => 
      `<div style="font-size:0.75rem;margin-top:2px;">• ${p.nombre} <span style="color:#64748b;">(${p.profesion})</span></div>`
    ).join('');
    const more = c.staff.length > 5 ? `<div style="font-size:0.72rem;color:#64748b;margin-top:4px;">+ ${c.staff.length - 5} más...</div>` : '';

    marker.bindPopup(`
      <div style="min-width:240px;">
        <div style="font-size:0.7rem;font-weight:700;color:#0ea5e9;text-transform:uppercase;letter-spacing:0.4px;">Centro ICAP</div>
        <div style="font-size:1.05rem;font-weight:800;color:#0f172a;margin:2px 0 6px;">${c.localidad}</div>
        <div style="font-size:0.78rem;color:#475569;margin-bottom:6px;">${c.nombre}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <span style="font-size:0.7rem;font-weight:700;padding:2px 6px;border-radius:4px;background:${c.estado==='completo'?'#dcfce7':c.estado==='parcial'?'#fef3c7':'#fee2e2'};color:${c.estado==='completo'?'#166534':c.estado==='parcial'?'#92400e':'#991b1b'};">
            ${c.estado==='completo'?'Equipo Completo':c.estado==='parcial'?'Cobertura Parcial':'Brecha Crítica'}
          </span>
          <span style="font-size:0.7rem;font-weight:600;padding:2px 6px;border-radius:4px;background:#e2e8f0;color:#334155;">${c.profesionales} profesionales</span>
          <span style="font-size:0.7rem;font-weight:600;padding:2px 6px;border-radius:4px;background:#e2e8f0;color:#334155;">${c.horas} hs/sem</span>
        </div>
        <div style="border-top:1px solid #e2e8f0;padding-top:6px;">
          <div style="font-size:0.72rem;font-weight:700;color:#334155;margin-bottom:2px;">Equipo:</div>
          ${staffPreview}
          ${more}
        </div>
        <button onclick="seleccionarCentroPorId('${c.id}')" 
                style="margin-top:10px;width:100%;background:#0ea5e9;color:#fff;border:none;padding:7px;border-radius:6px;font-weight:700;font-size:0.78rem;cursor:pointer;">
          Ver detalle completo
        </button>
      </div>
    `);

    marker.on('click', () => seleccionarCentro(c));
    markersLayer.addLayer(marker);
  });
}

// ===================== DETALLE =====================
function seleccionarCentro(c) {
  const sec = document.getElementById('detalleCentro');
  sec.classList.remove('hidden');

  document.getElementById('detalleTitulo').textContent = c.localidad;
  document.getElementById('detalleSubtitulo').textContent = 
    `${c.nombre} · ${c.profesionales} profesionales · ${c.horas} hs/semana · Región ${c.region || '—'}`;

  const tbody = document.getElementById('tablaProfesionales');
  tbody.innerHTML = '';

  c.staff.forEach(p => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50';
    tr.innerHTML = `
      <td class="px-3 py-2.5 font-medium text-slate-900">${p.nombre}</td>
      <td class="px-3 py-2.5 text-slate-700">${p.profesion}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs max-w-xs truncate" title="${p.actividad}">${p.actividad || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.dias || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.horario || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.dependencia || '—'}</td>
    `;
    tbody.appendChild(tr);
  });

  // Scroll suave al detalle
  sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function seleccionarCentroPorId(id) {
  const c = (window.CENTROS || []).find(x => x.id === id);
  if (c) seleccionarCentro(c);
}

// Exponer global para el popup
window.seleccionarCentroPorId = seleccionarCentroPorId;

// ===================== EVENTOS =====================
function bindEventos() {
  // Filtros
  ['filtroBusqueda', 'filtroLocalidad', 'filtroRegion', 'filtroEspecialidad'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const evt = id === 'filtroBusqueda' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      // Debounce ligero para búsqueda
      if (id === 'filtroBusqueda') {
        clearTimeout(window._searchTimer);
        window._searchTimer = setTimeout(aplicarFiltros, 220);
      } else {
        aplicarFiltros();
      }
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
    document.getElementById('detalleCentro').classList.add('hidden');
  });

  document.getElementById('btnVerTodo')?.addEventListener('click', () => {
    map.flyTo([-28.5, -57.8], 7, { duration: 0.9 });
  });

  document.getElementById('btnToggleRegiones')?.addEventListener('click', () => {
    regionesVisibles = !regionesVisibles;
    if (regionesLayer) {
      if (regionesVisibles) map.addLayer(regionesLayer);
      else map.removeLayer(regionesLayer);
    }
    const btn = document.getElementById('btnToggleRegiones');
    btn.classList.toggle('bg-sky-100', regionesVisibles);
    btn.classList.toggle('border-sky-300', regionesVisibles);
  });

  document.getElementById('btnToggleDeptos')?.addEventListener('click', () => {
    deptosVisibles = !deptosVisibles;
    if (deptosLayer) {
      if (deptosVisibles) map.addLayer(deptosLayer);
      else map.removeLayer(deptosLayer);
    }
    const btn = document.getElementById('btnToggleDeptos');
    btn.classList.toggle('bg-sky-100', deptosVisibles);
    btn.classList.toggle('border-sky-300', deptosVisibles);
  });

  document.getElementById('btnExportCSV')?.addEventListener('click', exportarCSV);
}

// ===================== EXPORT CSV =====================
function exportarCSV() {
  const centros = centrosVisibles.length ? centrosVisibles : (window.CENTROS || []);
  const rows = [['Localidad', 'Centro', 'Región', 'Estado', 'Profesionales', 'Horas/sem', 'Profesional', 'Profesión', 'Actividad', 'Días', 'Horario', 'Dependencia']];

  centros.forEach(c => {
    c.staff.forEach(p => {
      rows.push([
        c.localidad,
        c.nombre,
        c.region,
        c.estado,
        c.profesionales,
        c.horas,
        p.nombre,
        p.profesion,
        p.actividad,
        p.dias,
        p.horario,
        p.dependencia
      ]);
    });
  });

  const csv = rows.map(r => r.map(cell => {
    const s = String(cell ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') 
      ? `"${s.replace(/"/g, '""')}"` 
      : s;
  }).join(',')).join('\n');

  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Centros_ICAP_Corrientes_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

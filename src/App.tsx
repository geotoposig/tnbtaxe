/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { MapContainer, TileLayer } from 'react-leaflet';
import L from 'leaflet';
import '@geoman-io/leaflet-geoman-free';
import * as turf from '@turf/turf';
import { motion, AnimatePresence } from 'motion/react';
import { AreaChart, Calculator, MapIcon, Trash2, Info, ChevronRight, Menu, X, Coins, Search, Map as MapIconLucide, ChevronDown, Download, Layers, User, FileCheck, Landmark, FileText, ArrowRight } from 'lucide-react';
import domtoimage from 'dom-to-image-more';
import { jsPDF } from 'jspdf';
import proj4 from 'proj4';

// Projection definitions
// EPSG:26191 - Merchich / Nord Maroc
proj4.defs("EPSG:26191", "+proj=lcc +lat_1=33.3 +lat_0=33.3 +lon_0=-5.4 +k_0=0.999625769 +x_0=500000 +y_0=300000 +a=6378249.2 +b=6356515 +towgs84=31,146,47,0,0,0,0 +units=m +no_defs");

// Fix Leaflet icons
// @ts-ignore
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// ESRI Satellite Tile Layer
const SATELLITE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const INITIAL_CENTER: [number, number] = [32.86035, -7.55508]; // Center closer to Oulad Sghir/Mohammedia area

const PA_DESIGN_URL = 'https://raw.githubusercontent.com/sigtopo/tnboldsghir/refs/heads/main/Pa_Old_Sghir.geojson';
const TITRES_URL = 'https://raw.githubusercontent.com/sigtopo/tnboldsghir/refs/heads/main/titres_PA.geojson';

import { GeoJSON, Marker, Tooltip, Polyline, useMap, Popup } from 'react-leaflet';

// Component to display labels for land titles on the map
const TitreLabels = ({ data }: { data: any }) => {
  if (!data || !data.features) return null;

  return (
    <>
      {data.features.map((feature: any, idx: number) => {
        const titre = feature.properties.titre || feature.properties.FID;
        if (!titre) return null;

        // Calculate centroid for label placement
        const centroid = turf.centroid(feature);
        const [lng, lat] = centroid.geometry.coordinates;

        return (
          <Marker
            key={`titre-label-${idx}`}
            position={[lat, lng]}
            icon={L.divIcon({
              className: 'bg-transparent',
              html: `<div style="background-color: rgba(255,255,255,0.8); backdrop-filter: blur(4px); color: #000; padding: 2px 6px; border-radius: 4px; font-size: 8px; font-weight: bold; white-space: nowrap; border: 1px solid #e2e8f0; box-shadow: 0 1px 2px rgba(0,0,0,0.1);">${titre}</div>`
            })}
          />
        );
      })}
    </>
  );
};

// Component to handle auto-zooming to data
const ZoomToData = ({ data }: { data: any }) => {
  const map = useMap();
  
  useEffect(() => {
    if (data && map) {
      try {
        const geoJsonLayer = L.geoJSON(data);
        const bounds = geoJsonLayer.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
        }
      } catch (err) {
        console.error("Error fitting bounds:", err);
      }
    }
  }, [data, map]);

  return null;
};

// Component to display coordinates at map center
const CenterCoords = () => {
  const map = useMap();
  const [center, setCenter] = useState(map.getCenter());

  useEffect(() => {
    const onMove = () => setCenter(map.getCenter());
    map.on('move', onMove);
    return () => { map.off('move', onMove); };
  }, [map]);

  return (
    <div className="absolute bottom-4 left-4 z-[400] bg-black/50 text-white px-3 py-1 rounded text-[10px] font-mono tracking-tighter">
      COORD: {center.lat.toFixed(5)}° N, {center.lng.toFixed(5)}° W | DATA: GEOJSON_SYNCED | SAT_MOD: ACTIVE
    </div>
  );
};

// Component to handle external zoom commands and popup focus
const MapController = ({ selectedFeature, onTitreProcessed }: { selectedFeature: any, onTitreProcessed?: () => void }) => {
  const map = useMap();
  
  useEffect(() => {
    if (selectedFeature && map) {
      const geoJsonLayer = L.geoJSON(selectedFeature);
      const bounds = geoJsonLayer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [100, 100], maxZoom: 18 });
      }
    }
  }, [selectedFeature, map]);
  
  return null;
};

// Custom Control Component to manage drawing
const DrawingControls = ({ 
  onAreaChange,
  onPointsChange
}: { 
  onAreaChange: (area: number) => void,
  onPointsChange?: (points: [number, number][]) => void
}) => {
  const map = useMap();
  const drawnItemsRef = useRef<L.FeatureGroup>(new L.FeatureGroup());

  useEffect(() => {
    if (!map) return;

    map.addLayer(drawnItemsRef.current);
    
    // Setup Geoman controls
    map.pm.addControls({
      position: 'topleft',
      drawMarker: false,
      drawPolyline: false,
      drawRectangle: true,
      drawPolygon: true,
      drawCircle: false,
      drawCircleMarker: false,
      editMode: true,
      dragMode: true,
      cutLayer: false,
      removalMode: true,
    });

    const updateCalculations = () => {
      let totalArea = 0;
      let allPoints: [number, number][] = [];
      
      drawnItemsRef.current.eachLayer((layer: any) => {
        if (layer.toGeoJSON) {
          const geojson = layer.toGeoJSON();
          totalArea += turf.area(geojson);
          
          if (geojson.geometry.type === 'Polygon') {
             allPoints = geojson.geometry.coordinates[0].map((coord: any) => [coord[1], coord[0]]);
          }
        }
      });
      onAreaChange(totalArea);
      if (onPointsChange) onPointsChange(allPoints);
    };

    map.on('pm:create', (e: any) => {
      const { layer } = e;
      drawnItemsRef.current.addLayer(layer);
      updateCalculations();
      layer.on('pm:edit', updateCalculations);
    });

    map.on('pm:remove', updateCalculations);

    return () => {
      map.pm.removeControls();
      map.off('pm:create');
      map.off('pm:remove');
    };
  }, [map, onAreaChange, onPointsChange]);

  return null;
};

// Helper component to calculate and show lengths
const LengthLabels = ({ points }: { points: [number, number][] }) => {
  if (points.length < 2) return null;

  const labels = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const midpoint: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
    const distance = turf.distance(
      turf.point([p1[1], p1[0]]),
      turf.point([p2[1], p2[0]]),
      { units: 'meters' }
    );

    labels.push(
      <Marker 
        key={`label-${i}`} 
        position={midpoint} 
        icon={L.divIcon({
          className: 'bg-transparent',
          html: `<div style="background-color: rgba(255,255,255,0.9); backdrop-filter: blur(4px); padding: 2px 8px; border-radius: 4px; border: 1px solid #bfdbfe; box-shadow: 0 1px 2px rgba(0,0,0,0.05); font-size: 10px; font-weight: bold; color: #1d4ed8; white-space: nowrap;">${distance.toFixed(2)} م</div>`
        })}
      />
    );
  }
  return <>{labels}</>;
};

export default function App() {
  const [area, setArea] = useState<number>(0);
  const [pricePerMeter, setPricePerMeter] = useState<number>(2.0);
  const [paData, setPaData] = useState<any>(null);
  const [titresData, setTitresData] = useState<any>(null);
  const [showPA, setShowPA] = useState(true);
  const [showTitres, setShowTitres] = useState(true);
  const [showTitreLabels, setShowTitreLabels] = useState(true);
  const [selectedTitre, setSelectedTitre] = useState<any>(null);

  // Manual Coordinate Entry State
  const [manualPoints, setManualPoints] = useState<[number, number][]>([]);
  const [latInput, setLatInput] = useState<string>('');
  const [lngInput, setLngInput] = useState<string>('');
  const [coordType, setCoordType] = useState<'wgs84' | 'nord_maroc'>('wgs84');
  const [showGoToXY, setShowGoToXY] = useState(false);
  const [mapPoints, setMapPoints] = useState<[number, number][]>([]);

  // Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [ownerName, setOwnerName] = useState("");
  const [ownerCIN, setOwnerCIN] = useState("");
  const [ownerAddress, setOwnerAddress] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [declarantStatus, setDeclarantStatus] = useState("");
  const [activeView, setActiveView] = useState<'map' | 'form'>('map');
  const [zoomBounds, setZoomBounds] = useState<L.LatLngBounds | null>(null);
  const [isTnbExpanded, setIsTnbExpanded] = useState(true);
  const mapRef = useRef<L.Map | null>(null);

  // Fetch GeoJSON data
  useEffect(() => {
    fetch(PA_DESIGN_URL)
      .then(res => res.json())
      .then(data => setPaData(data))
      .catch(err => console.error("Error loading PA Design:", err));

    fetch(TITRES_URL)
      .then(res => res.json())
      .then(data => setTitresData(data))
      .catch(err => console.error("Error loading Titles:", err));
  }, []);

  const onAreaChangeInternal = useCallback((newArea: number) => {
    setArea(newArea);
  }, []);

  const removeManualPoint = (index: number) => {
    const newPoints = manualPoints.filter((_, i) => i !== index);
    setManualPoints(newPoints);
    if (newPoints.length >= 3) {
      const poly = turf.polygon([[...newPoints.map(p => [p[1], p[0]]), [newPoints[0][1], newPoints[0][0]]]]);
      setArea(turf.area(poly));
    } else if (newPoints.length === 0) {
      setArea(0);
    }
  };

  const addManualPoint = () => {
    let lat = parseFloat(latInput);
    let lng = parseFloat(lngInput);

    if (coordType === 'nord_maroc') {
      try {
        // [X, Y] projected -> [Lon, Lat] wgs84
        const [lon, la] = proj4("EPSG:26191", "WGS84", [lat, lng]);
        lat = la;
        lng = lon;
      } catch (err) {
        alert('خطأ في تحويل الإحداثيات');
        return;
      }
    }

    if (!isNaN(lat) && !isNaN(lng)) {
      const newPoints: [number, number][] = [...manualPoints, [lat, lng]];
      setManualPoints(newPoints);
      setLatInput('');
      setLngInput('');
      
      // Calculate area if we have a closed polygon (min 3 points)
      if (newPoints.length >= 3) {
        const poly = turf.polygon([[...newPoints.map(p => [p[1], p[0]]), [newPoints[0][1], newPoints[0][0]]]]);
        setArea(turf.area(poly));
      }
    }
  };

  const clearManual = () => {
    setManualPoints([]);
    setArea(0);
  };

  // Calculate selected titre stats
  const getSelectedStats = (feature: any) => {
    if (!feature) return null;
    const a = turf.area(feature);
    const p = turf.length(feature, { units: 'meters' });
    return {
      areaM: a,
      areaHa: a / 10000,
      perimeter: p
    };
  };

  const handleDownloadPDF = async () => {
    const mapElement = document.querySelector('.leaflet-container') as HTMLElement;
    if (!mapElement) return;

    try {
      const imgData = await domtoimage.toPng(mapElement, {
        copyStyles: true,
        quality: 1,
      });
      
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      
      const img = new Image();
      img.src = imgData;
      await new Promise(resolve => img.onload = resolve);
      
      const pdfHeight = (img.height * pdfWidth) / img.width;

      pdf.setFont("helvetica", "bold");
      pdf.text("TNB Report - Smart Platform", 10, 10);
      pdf.addImage(imgData, 'PNG', 0, 20, pdfWidth, pdfHeight);

      const tableTop = pdfHeight + 30;
      pdf.setFontSize(12);
      pdf.text("Property Details:", 10, tableTop);
      
      const name = selectedTitre 
        ? (selectedTitre.properties.titre || selectedTitre.properties.FID)
        : `Manual_Drawing_${INITIAL_CENTER[0].toFixed(4)}_${INITIAL_CENTER[1].toFixed(4)}`;

      pdf.setFont("helvetica", "normal");
      pdf.text(`Property Name: ${name}`, 10, tableTop + 10);
      pdf.text(`Area: ${area.toFixed(2)} sqm`, 10, tableTop + 20);
      pdf.text(`Price per sqm: ${pricePerMeter} Dh`, 10, tableTop + 30);
      pdf.text(`Total Amount: ${(area * pricePerMeter).toLocaleString()} Dh`, 10, tableTop + 40);

      pdf.save(`TNB_Report_${name}.pdf`);
    } catch (error) {
      console.error("PDF Export failed:", error);
      alert("حدث خطأ أثناء تصدير ملف PDF. يرجى المحاولة مرة أخرى.");
    }
  };

  const handleDownloadDeclaration = async () => {
    const template = document.getElementById('tax-declaration-template');
    const mapElement = document.querySelector('.leaflet-container') as HTMLElement;
    if (!template || !mapElement) return;

    try {
      // 1. Capture a clean map snapshot
      const mapImgData = await domtoimage.toPng(mapElement, {
        copyStyles: true,
        quality: 1,
      });

      // 2. Insert the map image into the template
      const mapPreviewInTemplate = document.getElementById('declaration-map-preview');
      if (mapPreviewInTemplate) {
        (mapPreviewInTemplate as HTMLImageElement).src = mapImgData;
      }

      // 3. Show template and capture it
      template.style.display = 'block';
      const imgData = await domtoimage.toPng(template, {
        quality: 1,
        width: 850,
        height: 1200, // Slightly more room for A4
      });
      template.style.display = 'none';

      const pdf = new jsPDF('p', 'mm', 'a4');
      pdf.addImage(imgData, 'PNG', 0, 0, 210, 297);
      
      const name = selectedTitre 
        ? (selectedTitre.properties.titre || selectedTitre.properties.FID)
        : "Selected_Property";
      
      const pdfBlobUrl = pdf.output('bloburl');
      window.open(pdfBlobUrl, '_blank');
      pdf.save(`Declaration_Tax_TNB_${name}.pdf`);
    } catch (error) {
      console.error("Declaration Export failed:", error);
      alert("حدث خطأ أثناء تصدير الإقرار. يرجى المحاولة مرة أخرى.");
    }
  };

  const currentArea = selectedTitre ? (getSelectedStats(selectedTitre)?.areaM || 0) : area;
  const currentTotalAmount = currentArea * pricePerMeter;

  // Filter Titles
  const filteredTitres = titresData?.features?.filter((f: any) => {
    const titre = f.properties.titre || f.properties.FID || '';
    return titre.toString().toLowerCase().includes(searchQuery.toLowerCase());
  }) || [];

  const handleTitreClick = (feature: any) => {
    setSelectedTitre(feature);
    setShowTitres(true);
  };

  const selectedStats = getSelectedStats(selectedTitre);
  const selectedCentroid = selectedTitre ? turf.centroid(selectedTitre).geometry.coordinates : null;
  const formattedCoords = selectedCentroid ? `${selectedCentroid[1].toFixed(6)}, ${selectedCentroid[0].toFixed(6)}` : '---';

  return (
    <div className="flex flex-col w-full h-full font-sans antialiased text-gray-900 bg-white overflow-hidden" dir="rtl">
      {/* Top Header Bar - Government Style */}
      <header className="h-16 w-full bg-[#004b87] text-white flex items-center justify-between px-8 z-[1100] shadow-xl relative">
        <div className="flex items-center gap-8">
          <div className="flex items-center gap-4">
            <div className="p-2 bg-white/10 rounded-xl border border-white/20">
              <Landmark className="w-6 h-6 text-emerald-400" />
            </div>
            <div className="flex flex-col">
              <span className="text-lg font-black tracking-tight text-white leading-tight">بوابة الأراضي الرقمية</span>
              <span className="text-[10px] font-bold text-blue-200 uppercase tracking-widest">Digital Land Portal - Oulad Sghir</span>
            </div>
          </div>

          <div className="h-8 w-[1px] bg-white/10 mx-2 hidden md:block"></div>

          {/* View Toggles */}
          <nav className="flex items-center gap-2">
            <button 
              onClick={() => setActiveView('map')}
              className={`flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-black transition-all ${activeView === 'map' ? 'bg-white text-[#004b87] shadow-lg' : 'text-white hover:bg-white/10'}`}
            >
              <MapIconLucide className="w-4 h-4" />
              الخريطة التفاعلية
            </button>
            <button 
              onClick={() => setActiveView('form')}
              className={`flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-black transition-all ${activeView === 'form' ? 'bg-white text-[#004b87] shadow-lg' : 'text-white hover:bg-white/10'}`}
            >
              <User className="w-4 h-4" />
              تعبئة الإقرار
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-4">
          {activeView === 'map' && (
            <button 
              onClick={() => setShowGoToXY(!showGoToXY)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all border shrink-0 ${showGoToXY ? 'bg-emerald-500 border-emerald-400 text-white shadow-lg' : 'bg-white/10 border-white/10 text-white hover:bg-white/20'}`}
              title="إدخال إحداثيات الموقع"
            >
              <MapIconLucide className="w-4 h-4" />
              <span>Go To XY</span>
            </button>
          )}
          <div className="text-right border-r border-white/20 pr-4">
            <div className="text-[10px] font-black text-blue-200 uppercase tracking-widest leading-none">جماعة أولاد الصغير</div>
            <p className="text-[11px] font-bold text-white mt-1">المملكة المغربية</p>
          </div>
        </div>
      </header>

      <div className="flex flex-1 w-full overflow-hidden relative">
        <AnimatePresence mode="wait">
          {activeView === 'map' ? (
            <motion.div 
              key="map-view"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="flex w-full h-full relative"
            >
        <AnimatePresence>
          {showGoToXY && (
            <motion.div 
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.95 }}
              className="absolute top-4 left-1/2 -translate-x-1/2 w-[340px] bg-white rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.3)] border border-gray-200 z-[1000] overflow-hidden"
            >
              <div className="p-4 bg-gray-50 border-b border-gray-100 flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">أداة إدخال الإحداثيات</span>
                </div>
                <button onClick={() => setShowGoToXY(false)} className="p-1 hover:bg-gray-200 rounded-md transition-colors">
                  <X className="w-4 h-4 text-gray-400 hover:text-red-500"/>
                </button>
              </div>
              
              <div className="p-5 flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest">نظام الإسقاط</label>
                  <select 
                    value={coordType}
                    onChange={(e) => setCoordType(e.target.value as any)}
                    className="w-full p-2.5 text-xs border border-gray-200 rounded-xl bg-gray-50 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 transition-all font-bold"
                  >
                    <option value="wgs84">WGS84 (Degrees)</option>
                    <option value="nord_maroc">Merchich (Nord Maroc)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest">{coordType === 'wgs84' ? 'Lat (N)' : 'X (Easting)'}</label>
                    <input 
                      type="number" 
                      value={latInput}
                      onChange={e => setLatInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full p-3 text-xs border border-gray-200 rounded-xl outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 transition-all font-mono"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest">{coordType === 'wgs84' ? 'Lng (W)' : 'Y (Northing)'}</label>
                    <input 
                      type="number" 
                      value={lngInput}
                      onChange={e => setLngInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full p-3 text-xs border border-gray-200 rounded-xl outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 transition-all font-mono"
                    />
                  </div>
                </div>

                <button 
                  onClick={addManualPoint}
                  className="w-full py-3 bg-emerald-600 text-white rounded-xl text-xs font-black hover:bg-emerald-700 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 active:scale-95"
                >
                  <MapIconLucide className="w-4 h-4" />
                  إضافة نقطة
                </button>
                
                {manualPoints.length > 0 && (
                  <div className="flex flex-col gap-3 mt-1 pt-4 border-t border-gray-100">
                    <div className="flex justify-between items-center px-1">
                      <span className="text-[10px] text-gray-400 font-black uppercase tracking-widest">النقاط المدخلة ({manualPoints.length})</span>
                      <button onClick={clearManual} className="text-[10px] text-red-500 hover:text-red-700 transition-colors font-black">حذف الكل</button>
                    </div>
                    <div className="max-h-40 overflow-y-auto flex flex-col gap-2 custom-scrollbar">
                       {manualPoints.map((p, idx) => (
                         <div key={`vp-${idx}`} className="flex justify-between items-center bg-gray-50 p-2 rounded-xl border border-gray-100 group hover:border-emerald-200 hover:bg-white transition-all">
                           <div className="flex items-center gap-3">
                             <div className="w-6 h-6 flex items-center justify-center bg-emerald-100 text-emerald-700 rounded-full text-[9px] font-black italic">
                               {idx + 1}
                             </div>
                             <span className="text-[10px] text-gray-600 font-mono tracking-tighter">{p[0].toFixed(5)}, {p[1].toFixed(5)}</span>
                           </div>
                           <button 
                             onClick={() => removeManualPoint(idx)}
                             className="text-gray-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all p-1"
                           >
                             <Trash2 className="w-3.5 h-3.5" />
                           </button>
                         </div>
                       ))}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Map Sidebar - Focused on Search & Discovery */}
        <aside className="w-80 h-full bg-white z-[500] shadow-2xl flex flex-col gap-6 border-l border-gray-100 overflow-y-auto custom-scrollbar p-6">
          <section className="flex flex-col gap-4">
            <h2 className="text-[11px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-500" />
              استكشاف الأراضي
            </h2>
            <div className="relative group">
              <input 
                type="text"
                placeholder="رقم الرسم العقاري..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 transition-all pr-12"
              />
              <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-300 group-focus-within:text-blue-500 transition-colors" />
            </div>

            {searchQuery && (
              <div className="flex flex-col gap-1">
                {filteredTitres.slice(0, 5).map((f: any, i: number) => (
                  <button
                    key={`search-${i}`}
                    onClick={() => handleTitreClick(f)}
                    className="p-3 text-right text-xs hover:bg-blue-50 rounded-xl flex items-center justify-between group transition-all"
                  >
                    <span className="font-bold text-gray-700">{f.properties.titre || f.properties.FID}</span>
                    <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-blue-500" />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="flex flex-col gap-4">
            <h2 className="text-[11px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-500" />
              طبقات العرض
            </h2>
            <div className="flex flex-col gap-2">
              {[
                { label: 'تصميم التهيئة (PA)', state: showPA, toggle: setShowPA },
                { label: 'الرسوم العقارية', state: showTitres, toggle: setShowTitres },
                { label: 'أرقام الرسوم', state: showTitreLabels, toggle: setShowTitreLabels }
              ].map((layer, idx) => (
                <button 
                  key={`layer-btn-${idx}`}
                  onClick={() => layer.toggle(!layer.state)}
                  className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${layer.state ? 'bg-white border-blue-200 shadow-sm' : 'bg-gray-50 border-transparent text-gray-400'}`}
                >
                  <span className="text-xs font-bold">{layer.label}</span>
                  <div className={`w-4 h-4 rounded-full border-2 transition-all ${layer.state ? 'bg-blue-500 border-blue-200' : 'bg-gray-200 border-transparent'}`} />
                </button>
              ))}
            </div>
          </section>

          <div className="mt-auto p-4 bg-blue-50 rounded-2xl border border-blue-100 flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500 rounded-lg text-white">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-[11px] font-black text-blue-900">جاهز للإقرار؟</h4>
                <p className="text-[9px] font-bold text-blue-600">انتقل لصفحة البيانات لتصدير الملفات</p>
              </div>
            </div>
            <button 
              onClick={() => setActiveView('form')}
              className="w-full py-3 bg-blue-600 text-white rounded-xl text-xs font-black hover:bg-blue-700 transition-all"
            >
              بدء الإقرار الضريبي
            </button>
          </div>
        </aside>

        {/* Map Viewport Area */}
        <main className="flex-1 relative h-full">
        <MapContainer
          center={INITIAL_CENTER}
          zoom={14}
          className="absolute inset-0 z-0"
          zoomControl={true}
          ref={mapRef}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.esri.com/">Esri</a>'
            url={SATELLITE_URL}
          />
          
          {/* Zoom Control Helper */}
          <MapController selectedFeature={selectedTitre} />

          {/* Auto-zoom on data load */}
          <ZoomToData data={paData} />
          
          {/* Labels for Titres */}
          {showTitres && showTitreLabels && (
            <TitreLabels data={titresData} />
          )}

          {/* GeoJSON Layers */}
          {showPA && paData && (
            <GeoJSON 
              data={paData} 
              style={{
                color: '#2563eb',
                weight: 3,
                fillColor: '#3b82f6',
                fillOpacity: 0.1,
                dashArray: '5, 10'
              }}
            />
          )}

          {showTitres && titresData && (
            <GeoJSON 
              data={titresData} 
              onEachFeature={(feature, layer) => {
                layer.on({
                  click: () => handleTitreClick(feature)
                });
              }}
              style={(feature) => ({
                color: selectedTitre === feature ? '#ef4444' : '#f97316',
                weight: selectedTitre === feature ? 4 : 2,
                fillColor: selectedTitre === feature ? '#fee2e2' : '#fb923c',
                fillOpacity: selectedTitre === feature ? 0.4 : 0.2
              })}
            />
          )}

          {/* Selected Feature Info (Side Lengths & Popup) */}
          {selectedTitre && (
            <>
              <LengthLabels points={selectedTitre.geometry.type === 'Polygon' ? selectedTitre.geometry.coordinates[0].map((c: any) => [c[1], c[0]]) : []} />
              <Popup 
                position={L.geoJSON(selectedTitre).getBounds().getCenter()}
                onClose={() => setSelectedTitre(null)}
                className="custom-government-popup"
              >
                <div className="p-5 min-w-[300px] bg-white rounded-2xl font-sans" dir="rtl">
                  <div className="flex items-center gap-3 mb-5 pb-4 border-b border-gray-100">
                    <div className="w-10 h-10 rounded-xl bg-blue-900 flex items-center justify-center text-white shadow-lg shadow-blue-900/20">
                      <Landmark className="w-5 h-5" />
                    </div>
                   <div>
                     <h3 className="font-black text-sm text-gray-900 leading-tight">معطيات العقار المختار</h3>
                     <p className="text-[10px] text-blue-600 font-black uppercase tracking-[0.1em]">جماعة أولاد الصغير</p>
                   </div>
                  </div>

                  <div className="space-y-3.5">
                    <div className="flex justify-between items-center p-2.5 bg-gray-50 rounded-xl">
                       <span className="text-gray-500 font-bold text-xs">رقم الرسم:</span>
                       <span className="font-black text-sm text-blue-800">{selectedTitre.properties.titre || selectedTitre.properties.FID}</span>
                    </div>
                    
                    <div className="grid grid-cols-2 gap-3">
                       <div className="flex flex-col p-2.5 border border-gray-100 rounded-xl">
                         <span className="text-[9px] font-black text-gray-400 uppercase">المساحة م²</span>
                         <span className="text-sm font-black text-gray-900">{selectedStats?.areaM.toFixed(2)}</span>
                       </div>
                       <div className="flex flex-col p-2.5 border border-gray-100 rounded-xl">
                         <span className="text-[9px] font-black text-gray-400 uppercase">هكتار</span>
                         <span className="text-sm font-black text-gray-900">{selectedStats?.areaHa.toFixed(4)}</span>
                       </div>
                    </div>
                  </div>

                  <div className="mt-6 pt-4 border-t border-gray-100 space-y-4">
                    <div className="flex justify-between items-center bg-emerald-50 p-3 rounded-2xl border border-emerald-100/50">
                       <div className="flex flex-col">
                         <span className="text-[10px] font-black text-emerald-600 uppercase">الرسم المستحق (2.0)</span>
                         <span className="text-lg font-black text-emerald-900 leading-none">{(selectedStats?.areaM ? (selectedStats.areaM * 2) : 0).toLocaleString()} <span className="text-xs">درهم</span></span>
                       </div>
                    </div>
                    
                    <button 
                      onClick={() => setActiveView('form')}
                      className="w-full py-4 bg-blue-900 text-white rounded-2xl text-sm font-black hover:bg-blue-950 transition-all shadow-xl shadow-blue-900/10 flex items-center justify-center gap-2 group active:scale-95"
                    >
                      <span>تعبئة وتصدير الإقرار</span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-[-4px] transition-transform" />
                    </button>
                  </div>
                </div>
              </Popup>
            </>
          )}

          {/* Manual Drawing Layer */}
          {manualPoints.length > 0 && (
            <>
              <Polyline positions={manualPoints} color="#10b981" weight={4} />
              {manualPoints.length >= 3 && (
                <GeoJSON 
                  data={turf.polygon([[...manualPoints.map(p => [p[1], p[0]]), [manualPoints[0][1], manualPoints[0][0]]]])}
                  style={{ fillColor: '#10b981', fillOpacity: 0.3, color: '#10b981' }}
                />
              )}
              {manualPoints.map((p, i) => (
                <Marker 
                  key={`m-${i}`} 
                  position={p} 
                  icon={L.divIcon({ 
                    html: `<div style="width: 8px; height: 8px; background-color: white; border: 2px solid #10b981; border-radius: 50%;"></div>`,
                    className: 'bg-transparent' 
                  })} 
                />
              ))}
              <LengthLabels points={manualPoints} />
            </>
          )}

          {/* Dynamic Map Points (from drawing) */}
          <LengthLabels points={mapPoints} />

          <DrawingControls 
            onAreaChange={onAreaChangeInternal} 
            onPointsChange={setMapPoints}
          />
          
          {/* Custom Overlays for satellite aesthetic */}
          <div className="absolute inset-0 z-[400] map-grid-overlay pointer-events-none opacity-40"></div>
          
          <CenterCoords />
        </MapContainer>
      </main>
    </motion.div>
  ) : (
    <motion.div 
      key="form-view"
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="flex-1 w-full bg-gray-50 flex overflow-hidden"
    >
      <div className="flex-1 overflow-y-auto p-8 lg:p-12 custom-scrollbar">
        <div className="max-w-4xl mx-auto space-y-8">
          {/* Header Info */}
          <div className="bg-[#004b87] rounded-3xl p-8 text-white shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/2 blur-3xl"></div>
            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-200">الإقرار بالملكية</span>
                <h2 className="text-3xl font-black">تفاصيل الوعاء الضريبي</h2>
                <p className="text-blue-100 text-sm font-bold opacity-80">يرجى تعبئة كافة البيانات بدقة لضمان صحة الإقرار الضريبي</p>
              </div>
              <div className="bg-white/10 backdrop-blur-md rounded-2xl p-6 border border-white/20 text-center flex flex-col gap-1 min-w-[200px]">
                <span className="text-[10px] font-black uppercase tracking-widest text-blue-200">المساحة الإجمالية</span>
                <div className="flex items-baseline justify-center gap-1">
                  <span className="text-4xl font-black text-emerald-400">{currentArea.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  <span className="text-xs font-black text-white/60 uppercase tracking-tighter">م²</span>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Owner Form */}
            <div className="lg:col-span-2 space-y-6">
              <div className="bg-white rounded-3xl p-8 shadow-sm border border-gray-100 space-y-6">
                <div className="flex items-center gap-3 pb-4 border-b border-gray-100">
                  <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center">
                    <User className="w-5 h-5 text-orange-600" />
                  </div>
                  <h3 className="text-lg font-black text-gray-900">هوية صاحب الإقرار</h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-wider pr-2">الاسم الكامل / الاسم التجاري</label>
                    <input 
                      type="text" 
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="أدخل الاسم الرباعي كما هو مثبت في البطاقة"
                      className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-wider pr-2">رقم بطاقة التعريف الوطنية</label>
                    <input 
                      type="text" 
                      value={ownerCIN}
                      onChange={(e) => setOwnerCIN(e.target.value)}
                      placeholder="مثلاً: AB123456"
                      className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-wider pr-2">رقم الهاتف للاتصال</label>
                    <input 
                      type="text" 
                      value={ownerPhone}
                      onChange={(e) => setOwnerPhone(e.target.value)}
                      placeholder="06XXXXXXXX"
                      className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                    />
                  </div>
                  <div className="space-y-2 col-span-1 md:col-span-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-wider pr-2">العنوان الكامل للمراسلة</label>
                    <input 
                      type="text" 
                      value={ownerAddress}
                      onChange={(e) => setOwnerAddress(e.target.value)}
                      placeholder="أدخل عنوان السكنى الحالي"
                      className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-wider pr-2">البريد الإلكتروني</label>
                    <input 
                      type="email" 
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      placeholder="example@mail.com"
                      className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-wider pr-2">صفة صاحب الإقرار</label>
                    <select 
                      value={declarantStatus}
                      onChange={(e) => setDeclarantStatus(e.target.value)}
                      className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm appearance-none"
                    >
                      <option value="">اختر الصفة...</option>
                      <option value="owner">مالك</option>
                      <option value="proxy">وكيل</option>
                      <option value="co-owner">شريك في الملكية</option>
                      <option value="legal-rep">ممثل قانوني</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Map Summary Overlay */}
              <div className="bg-emerald-900 rounded-3xl p-8 text-white relative overflow-hidden flex flex-col md:flex-row items-center justify-between gap-6 shadow-xl shadow-emerald-900/10">
                 <div className="space-y-2">
                    <h4 className="text-xl font-black">البيانات التقنية للعقار</h4>
                    <div className="flex items-center gap-4 text-emerald-300 text-xs font-bold">
                       <div className="flex items-center gap-2">
                          <div className="w-1.5 h-1.5 rounded-full bg-emerald-400"></div>
                          <span>{selectedTitre ? (selectedTitre.properties.titre || selectedTitre.properties.FID) : 'رسم غير محدد'}</span>
                       </div>
                       <div className="flex items-center gap-2">
                          <div className="w-1.5 h-1.5 rounded-full bg-emerald-400"></div>
                          <span>{(currentArea / 10000).toFixed(4)} هكتار</span>
                       </div>
                    </div>
                 </div>
                 <div className="flex gap-3">
                    <button 
                      onClick={handleDownloadDeclaration}
                      className="flex-1 lg:flex-none px-10 py-5 bg-blue-900 text-white rounded-3xl font-black text-base flex items-center justify-center gap-3 hover:bg-blue-950 transition-all active:scale-95 shadow-2xl shadow-blue-900/20"
                    >
                      <FileCheck className="w-6 h-6" />
                      تصدير الإقرار النهائي الموحد
                    </button>
                    <button 
                      onClick={handleDownloadPDF}
                      className="px-6 py-5 bg-white text-gray-400 rounded-3xl font-bold text-sm flex items-center gap-2 hover:bg-gray-50 transition-all border border-gray-100"
                    >
                      <Download className="w-4 h-4" />
                      تقرير إضافي
                    </button>
                 </div>
              </div>
            </div>

            {/* Tax Calculation Card */}
            <div className="space-y-6">
              <div className="bg-white rounded-3xl p-8 shadow-sm border border-gray-100 flex flex-col gap-8 h-full">
                <div className="space-y-2">
                  <h3 className="text-lg font-black text-gray-900">حساب الرسم المحلى</h3>
                  <p className="text-[10px] font-bold text-gray-400 leading-relaxed uppercase">الضريبة السنوية على الأراضي الحضرية غير المبنية (TNB)</p>
                </div>

                <div className="space-y-6">
                  <div className="flex flex-col gap-2">
                    <label className="text-[11px] font-black text-gray-400 uppercase tracking-widest pr-2">سعر المتر المربع (درهم)</label>
                    <div className="relative">
                      <input 
                        type="number" 
                        value={pricePerMeter}
                        onChange={(e) => setPricePerMeter(parseFloat(e.target.value) || 0)}
                        className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl text-xl font-black text-emerald-700 outline-none focus:border-emerald-500 focus:bg-white transition-all text-center"
                      />
                    </div>
                  </div>

                  <div className="p-6 bg-emerald-50 rounded-3xl border border-emerald-100 text-center space-y-2">
                    <span className="text-[11px] font-black text-emerald-600 uppercase tracking-widest block">الرسم السنوي المستحق</span>
                    <div className="flex items-baseline justify-center gap-2">
                      <span className="text-4xl font-black text-emerald-900">{currentTotalAmount.toLocaleString()}</span>
                      <span className="text-sm font-black text-emerald-600">درهم</span>
                    </div>
                  </div>

                  <div className="space-y-4 pt-4">
                    <div className="flex items-center justify-between text-xs px-2">
                      <span className="text-gray-400 font-bold">المساحة م²</span>
                      <span className="text-gray-800 font-black">{currentArea.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs px-2 border-t border-gray-50 pt-2 mt-2">
                      <span className="text-gray-400 font-bold">المساحة هكتار</span>
                      <span className="text-gray-800 font-black">{(currentArea / 10000).toFixed(4)}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs px-2 border-t border-gray-50 pt-2 mt-2">
                      <span className="text-gray-400 font-bold">الموقع</span>
                      <span className="text-gray-800 font-black">جماعة أولاد الصغير</span>
                    </div>
                    <div className="flex items-center justify-between text-xs px-2 border-t border-gray-50 pt-2 mt-2">
                      <span className="text-gray-400 font-bold">الإحداثيات</span>
                      <span className="text-blue-600 font-mono text-[10px] font-bold">{formattedCoords}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs px-2 border-t border-gray-50 pt-2 mt-2">
                      <span className="text-gray-400 font-bold">رقم العقار</span>
                      <span className="text-blue-700 font-black">{selectedTitre ? (selectedTitre.properties.titre || selectedTitre.properties.FID) : '---'}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  )}
</AnimatePresence>
      <div id="tax-declaration-template" className="bg-white p-14 text-right" style={{ display: 'none', position: 'absolute', left: '-10000px', width: '850px', minHeight: '1200px', fontFamily: '"Arial", sans-serif', direction: 'rtl' }}>
        
        {/* Header Section based on user's structure */}
        <div className="flex justify-start mb-10 w-full">
          <div className="text-right space-y-0.5 text-[14px] font-bold">
            <div>المملكة المغربية</div>
            <div>وزارة الداخلية</div>
            <div>جهة الدار البيضاء - سطات</div>
            <div>عمالة إقليم سطات</div>
            <div>دائرة سطات الجنوبية</div>
            <div>قيادة أولاد الصغير أولاد عفيف</div>
            <div>جماعة أولاد الصغير</div>
          </div>
        </div>

        <div className="text-center mb-10">
          <div className="text-[32px] font-black mb-1">إقـــــرار</div>
          <div className="text-[24px] font-bold">بامتلاك أرض حضرية غير مبنية لسنة: 2026</div>
        </div>

        <div className="space-y-8 text-[18px] leading-[1.8]">
          <div className="flex items-end gap-2 pr-2">
            <span className="font-bold underline">الاسم الشخصي والعائلي أو الاسم التجاري:</span>
            <span className="flex-1 border-b border-dotted border-gray-400 font-bold px-2">{ownerName || '...............................................................'}</span>
          </div>

          <div className="flex items-end gap-2 pr-2">
            <span className="font-bold underline">عنوان السكنى الاعتيادية أو المؤسسة الرئيسية:</span>
            <span className="flex-1 border-b border-dotted border-gray-400 px-2">{ownerAddress || '...............................................................'}</span>
          </div>

          <div className="flex items-end gap-2 pr-2">
            <span className="font-bold underline">رقم بطاقة التعريف الوطنية أو رقم الإقامة:</span>
            <span className="flex-1 border-b border-dotted border-gray-400 px-2">{ownerCIN || '...............................................................'}</span>
          </div>

          <div className="flex items-end gap-4 pr-2">
            <div className="flex-1 flex items-end gap-2">
              <span className="font-bold underline">رقم الهاتف:</span>
              <span className="flex-1 border-b border-dotted border-gray-400 px-2">{ownerPhone || '...............................................'}</span>
            </div>
            <div className="flex-[0.8] flex items-end gap-2">
              <span className="font-bold underline">البريد الإلكتروني:</span>
              <span className="flex-1 border-b border-dotted border-gray-400 px-2">{ownerEmail || '..............................'}</span>
            </div>
          </div>

          <div className="flex items-end gap-2 pr-2">
            <span className="font-bold underline">صفة صاحب الإقرار:</span>
            <span className="flex-1 border-b border-dotted border-gray-400 px-2">
              {declarantStatus === 'owner' ? 'مالك' : 
               declarantStatus === 'proxy' ? 'وكيل' : 
               declarantStatus === 'co-owner' ? 'شريك في الملكية' : 
               declarantStatus === 'legal-rep' ? 'ممثل قانوني' : 
               declarantStatus || '...............................................................'}
            </span>
          </div>

          <div className="flex items-end gap-2 pr-2">
            <span className="font-bold underline">رقم الرسم العقاري:</span>
            <span className="flex-1 border-b border-dotted border-black px-2 font-black text-[22px]">
              {selectedTitre ? (selectedTitre.properties.titre || selectedTitre.properties.FID) : '...............................................................'}
            </span>
          </div>

          <div className="flex items-end gap-4 pr-2">
            <div className="flex-1 flex items-end gap-2">
              <span className="font-bold underline">موقع العقار:</span>
              <span className="flex-1 border-b border-dotted border-gray-400 px-2 text-[15px]">أولاد الصغير</span>
            </div>
            <div className="flex-1 flex items-end gap-2">
              <span className="font-bold underline">الإحداثيات:</span>
              <span className="flex-1 border-b border-dotted border-gray-400 px-2 font-mono text-[14px]">
                {formattedCoords}
              </span>
            </div>
          </div>

          <div className="flex items-end gap-4 pr-2">
            <div className="flex-1 flex items-end gap-2">
              <span className="font-bold underline">المساحة (بالمتر المربع):</span>
              <span className="flex-1 border-b border-dotted border-black px-2 font-black text-[20px]">{currentArea.toFixed(2)}</span>
            </div>
            <div className="flex-[0.7] flex items-end gap-2">
              <span className="font-bold underline">بالهكتار:</span>
              <span className="flex-1 border-b border-dotted border-black px-2">{(currentArea / 10000).toFixed(4)}</span>
            </div>
          </div>

          <div className="flex flex-col gap-4 bg-slate-50 p-6 rounded-2xl border-2 border-slate-200">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[19px] text-slate-700">ثمن المتر المربع المختار:</span>
              <span className="font-black text-2xl text-slate-900 underline decoration-emerald-500 decoration-4">{pricePerMeter} درهم</span>
            </div>
            <div className="flex items-center justify-between pt-4 border-t-2 border-slate-200">
              <span className="font-black text-[22px] text-emerald-900 underline">الرسم المستحق بالدرهم:</span>
              <div className="flex items-baseline gap-2">
                <span className="text-[36px] font-black text-emerald-700">{currentTotalAmount.toLocaleString()}</span>
                <span className="font-bold text-emerald-600">درهم</span>
              </div>
            </div>
          </div>

          {/* Map Preview for Context */}
          <div className="mt-4 border-4 border-slate-900 rounded-3xl overflow-hidden h-[320px] shadow-2xl relative bg-slate-100">
             <div className="absolute top-4 right-4 bg-black text-white px-4 py-1.5 rounded-full text-[11px] font-black z-20 shadow-xl uppercase tracking-widest">معاينة الرسم العقاري</div>
             <img id="declaration-map-preview" className="w-full h-full object-cover" src={undefined} alt="Property View" />
          </div>
        </div>

        <div className="mt-12 text-center text-[20px] font-bold text-gray-800 py-10 border-y border-gray-100">
          آنا الموقع أسفله اشهد بصحة البيانات الواردة بهذا الإقرار.
        </div>

        <div className="mt-12 flex justify-between pr-4 items-start pt-8">
          <div className="text-[20px] space-y-4">
            <div>في : <span className="font-black">أولاد الصغير</span></div>
            <div>بتاريخ: <span className="font-black">{new Date().toLocaleDateString('ar-MA')}</span></div>
          </div>
          <div className="text-center space-y-20 pl-20 pt-4">
             <div className="font-black text-[22px] underline decoration-2">إمضاء المصرح</div>
             <div className="text-gray-300 text-sm italic">ختم وتوقيع الإدارة (خاص بالمصلحة)</div>
          </div>
        </div>
      </div>
    </div>
  </div>
);
}

import React, { useState, useEffect, useRef } from 'react';
import { Jeepney, Terminal, RouteStop, TripDirection } from '../types';
import { useAuth } from '../context/AuthContext';
import { useTransit } from '../context/TransitContext';
import { calculateBearing, getDistanceKm } from '../utils/geoUtils';
import { 
  Play, 
  Square, 
  Radio, 
  Navigation, 
  ShieldCheck, 
  AlertTriangle, 
  Clock, 
  Gauge, 
  Users, 
  Compass, 
  CheckCircle2, 
  MapPin, 
  UserCheck, 
  LocateFixed, 
  AlertOctagon,
  ArrowRightLeft,
  ChevronDown
} from 'lucide-react';
import { DriverGrabMap } from '../components/map/DriverGrabMap';

interface DriverConsoleViewProps {
  assignedJeepney?: Jeepney;
  terminals: Terminal[];
  stops: RouteStop[];
  onLogout?: () => void;
  onRequestSignOut?: () => void;
}

export const DriverConsoleView: React.FC<DriverConsoleViewProps> = ({
  assignedJeepney: propJeepney,
  terminals,
  stops,
  onLogout,
  onRequestSignOut,
}) => {
  const { currentDriver, logoutDriver, updateDriver } = useAuth();
  const { 
    jeepneys, 
    onlineCommuters,
    claimDriverUnit,
    updateJeepney,
    updateJeepneyPassengers, 
    startTrip, 
    endTrip, 
    triggerSosAlert,
  } = useTransit();

  const fallbackUnit: Jeepney = {
    id: 'puj-standby',
    jeepneyCode: 'PLM-01',
    plateNumber: 'NCS-4182',
    modelType: 'modern_euro4',
    capacity: 20,
    currentPassengers: 0,
    status: 'at_terminal',
    currentLat: 14.38909,
    currentLng: 121.02559,
    heading: 182,
    speedKmh: 0,
    accuracyMeters: 4.0,
    lastGpsUpdate: 'Just now',
    direction: 'PLMun_to_Alabang',
    destinationName: 'Alabang South Station',
    nextStopName: 'PLMun Main Terminal',
    etaMinutes: 0,
    distanceRemainingKm: 0,
  };

  // Find dynamic jeepney assigned to current logged-in driver from live TransitContext
  const activeJeepney = (currentDriver?.assignedJeepneyId && jeepneys.find(j => j.id === currentDriver.assignedJeepneyId))
    || (currentDriver && jeepneys.find(j => j.driverName?.toLowerCase() === currentDriver.fullName.toLowerCase()))
    || (propJeepney && jeepneys.find(j => j.id === propJeepney.id))
    || jeepneys[0]
    || fallbackUnit;

  const [gpsStatus, setGpsStatus] = useState<'acquiring' | 'locked' | 'denied'>('acquiring');
  const [gpsAccuracy, setGpsAccuracy] = useState<number>(activeJeepney.accuracyMeters || 3.5);
  const [direction, setDirection] = useState<TripDirection>(activeJeepney.direction || 'PLMun_to_Alabang');
  const [showHazardModal, setShowHazardModal] = useState<boolean>(false);
  const [hazardReason, setHazardReason] = useState<string>('Heavy traffic jam / congestion at Putatan');
  const [sosSentToast, setSosSentToast] = useState<boolean>(false);

  const isTripActive = activeJeepney.status === 'en_route';
  const activeDriverName = currentDriver?.fullName || activeJeepney.driverName || 'Juan Dela Cruz';
  const activeLicense = currentDriver?.licenseNumber || 'N02-14-089234';
  const activeDutyStatus = currentDriver?.status || 'on_duty';

  const handleToggleDutyStatus = () => {
    if (!currentDriver) return;
    const nextStatus = activeDutyStatus === 'on_duty' ? 'on_break' : 'on_duty';
    updateDriver(currentDriver.id, { status: nextStatus });
    if (nextStatus === 'on_break') {
      updateJeepney(activeJeepney.id, {
        status: 'offline',
        driverShiftStatus: 'on_break',
        speedKmh: 0,
        lastGpsUpdate: 'On Break',
      });
    } else {
      updateJeepney(activeJeepney.id, {
        status: 'at_terminal',
        driverShiftStatus: 'on_duty',
        speedKmh: 0,
        lastGpsUpdate: 'Just now',
      });
    }
  };

  const handleEndShift = () => {
    if (onRequestSignOut) {
      onRequestSignOut();
      return;
    }
    const confirmLogout = window.confirm('Sign out of Driver Console?');
    if (confirmLogout) {
      if (!isTripActive) {
        updateJeepney(activeJeepney.id, {
          status: 'offline',
          driverShiftStatus: 'off_duty',
          speedKmh: 0,
          currentPassengers: 0,
          etaMinutes: 0,
          distanceRemainingKm: 0,
          lastGpsUpdate: 'Offline',
        });
      }
      logoutDriver({ keepOnDuty: isTripActive });
      if (onLogout) onLogout();
    }
  };

  // Bring driver's assigned jeepney online and sync driver identity upon opening the console
  useEffect(() => {
    if (currentDriver && currentDriver.status === 'off_duty') {
      updateDriver(currentDriver.id, { status: 'on_duty' });
    }
    if (
      activeDutyStatus !== 'on_break' &&
      (activeJeepney.status === 'offline' ||
        activeJeepney.driverShiftStatus !== 'on_duty' ||
        activeJeepney.driverName !== activeDriverName ||
        (currentDriver?.id && activeJeepney.assignedDriverId !== currentDriver.id))
    ) {
      updateJeepney(activeJeepney.id, {
        status: activeJeepney.status === 'offline' ? 'at_terminal' : activeJeepney.status,
        driverShiftStatus: 'on_duty',
        driverName: activeDriverName,
        assignedDriverId: currentDriver?.id,
        direction: direction,
        lastGpsUpdate: 'Just now',
      });
    }
  }, [activeJeepney.id, activeJeepney.status, activeJeepney.driverShiftStatus, activeJeepney.driverName, activeJeepney.assignedDriverId, activeDriverName, activeDutyStatus, currentDriver, direction, updateDriver, updateJeepney]);

  // Passenger Count Actions
  const handlePassengerChange = (delta: number) => {
    const newCount = Math.max(0, Math.min(activeJeepney.capacity, activeJeepney.currentPassengers + delta));
    updateJeepneyPassengers(activeJeepney.id, newCount);
  };

  // Start / End Trip Actions (never auto-moves or teleports vehicle — movement strictly follows real driver GPS)
  const handleToggleTrip = () => {
    if (isTripActive) {
      const confirmEnd = window.confirm(`End current trip and arrive at ${direction === 'PLMun_to_Alabang' ? 'Alabang South Station' : 'PLMun Terminal'}?`);
      if (confirmEnd) {
        endTrip(activeJeepney.id, { preserveLocation: true });
        // Switch next planned direction
        setDirection(prev => prev === 'PLMun_to_Alabang' ? 'Alabang_to_PLMun' : 'PLMun_to_Alabang');
      }
    } else {
      if (currentDriver && currentDriver.status !== 'on_duty') {
        updateDriver(currentDriver.id, { status: 'on_duty' });
      }
      startTrip(activeJeepney.id, direction, {
        preserveLocation: true,
        driverName: activeDriverName,
        assignedDriverId: currentDriver?.id,
      });
    }
  };

  // Mark THIS tab as the authoritative live GPS publisher for this driver's jeepney
  useEffect(() => {
    claimDriverUnit(activeJeepney.id);
    return () => {
      claimDriverUnit(null);
    };
  }, [activeJeepney.id, claimDriverUnit]);

  // Refs for real GPS heading and movement tracking
  const latestHeadingRef = useRef<number>(activeJeepney.heading || 182);
  const lastGpsFixRef = useRef<[number, number] | null>(null);
  const lastGpsTimeRef = useRef<number>(0);

  useEffect(() => {
    if (typeof activeJeepney.heading === 'number') {
      latestHeadingRef.current = activeJeepney.heading;
    }
  }, [activeJeepney.heading]);

  // Emergency SOS Trigger
  const handleTriggerEmergencySos = () => {
    triggerSosAlert(
      activeJeepney.id,
      activeDriverName,
      `EMERGENCY SOS: Driver reported immediate vehicle breakdown or medical emergency near ${activeJeepney.nextStopName || 'corridor'}.`,
      'EMERGENCY_SOS',
      'critical'
    );
    setSosSentToast(true);
    setTimeout(() => setSosSentToast(false), 5000);
  };

  // Road Hazard Trigger
  const handleSendHazardAlert = () => {
    triggerSosAlert(
      activeJeepney.id,
      activeDriverName,
      `ROAD HAZARD: ${hazardReason} reported by Unit ${activeJeepney.jeepneyCode}.`,
      'ROUTE_DEVIATION',
      'high'
    );
    setShowHazardModal(false);
    setSosSentToast(true);
    setTimeout(() => setSosSentToast(false), 5000);
  };

  // Fully functional automatic Real Device Geolocation on login
  useEffect(() => {
    let initialAcquired = false;
    try {
      const stored = localStorage.getItem('jeeptrack_driver_last_login_gps');
      if (stored) {
        const cachedGps = JSON.parse(stored);
        if (Date.now() - cachedGps.timestamp < 300000) { // within last 5 minutes
          initialAcquired = true;
          const roundedAcc = Math.round(cachedGps.accuracy || 4);
          setGpsStatus('locked');
          setGpsAccuracy(roundedAcc);
          lastGpsFixRef.current = [cachedGps.lat, cachedGps.lng];

          updateJeepney(activeJeepney.id, {
            currentLat: cachedGps.lat,
            currentLng: cachedGps.lng,
            speedKmh: cachedGps.speed || 0,
            heading: cachedGps.heading || latestHeadingRef.current,
            accuracyMeters: roundedAcc,
            lastGpsUpdate: 'Just now',
          });
        }
      }
    } catch (e) {}

    // Automatically request real device GPS coordinates with high accuracy
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      if (!initialAcquired) setGpsStatus('acquiring');

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude, speed, heading, accuracy } = position.coords;
          const speedKmh = speed !== null && !isNaN(speed) && speed > 0.3 ? Math.round(speed * 3.6) : 0;
          const roundedAcc = Math.round(accuracy);
          const nextHeading = heading !== null && !isNaN(heading) ? heading : latestHeadingRef.current;

          setGpsStatus('locked');
          setGpsAccuracy(roundedAcc);
          lastGpsFixRef.current = [latitude, longitude];
          latestHeadingRef.current = nextHeading;

          updateJeepney(activeJeepney.id, {
            currentLat: latitude,
            currentLng: longitude,
            speedKmh: speedKmh,
            heading: nextHeading,
            accuracyMeters: roundedAcc,
            lastGpsUpdate: 'Just now',
          });
        },
        (err) => {
          console.warn('Initial live GPS acquisition error:', err.message);
          if (!initialAcquired) {
            setGpsStatus('denied');
          }
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    } else {
      setGpsStatus('denied');
    }
  }, [activeJeepney.id, updateJeepney]);

  // Continuous Live GPS Watcher (vehicle ONLY moves when real device GPS detects actual movement)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, speed, heading, accuracy } = position.coords;
        const nowMs = Date.now();
        const roundedAcc = Math.round(accuracy);

        // Derive heading & fallback speed from movement vector when hardware sensors report null
        let resolvedHeading = latestHeadingRef.current;
        let speedKmh = speed !== null && !isNaN(speed) && speed > 0.3 ? Math.round(speed * 3.6) : 0;

        if (lastGpsFixRef.current) {
          const movedKm = getDistanceKm(lastGpsFixRef.current, [latitude, longitude]);
          const dtSec = lastGpsTimeRef.current ? (nowMs - lastGpsTimeRef.current) / 1000 : 0;
          if (heading !== null && !isNaN(heading)) {
            resolvedHeading = heading;
          } else if (movedKm > 0.003) {
            resolvedHeading = Math.round(calculateBearing(lastGpsFixRef.current, [latitude, longitude]));
          }
          if (speedKmh === 0 && (speed === null || isNaN(speed)) && movedKm > 0.004 && dtSec >= 0.5 && dtSec <= 15) {
            const derived = Math.round(movedKm / (dtSec / 3600));
            if (derived >= 2 && derived <= 90) {
              speedKmh = derived;
            }
          }
        } else if (heading !== null && !isNaN(heading)) {
          resolvedHeading = heading;
        }

        lastGpsFixRef.current = [latitude, longitude];
        lastGpsTimeRef.current = nowMs;
        latestHeadingRef.current = resolvedHeading;
        setGpsStatus('locked');
        setGpsAccuracy(roundedAcc);

        const destCoord: [number, number] = direction === 'PLMun_to_Alabang'
          ? [14.42076, 121.04357]
          : [14.38909, 121.02559];
        const remainingKm = Math.max(0.1, +(getDistanceKm([latitude, longitude], destCoord) * 1.35).toFixed(1));
        const etaMins = Math.max(1, Math.round((remainingKm / Math.max(15, speedKmh || 20)) * 60));

        updateJeepney(activeJeepney.id, {
          currentLat: latitude,
          currentLng: longitude,
          speedKmh: speedKmh,
          heading: resolvedHeading,
          accuracyMeters: roundedAcc,
          distanceRemainingKm: remainingKm,
          etaMinutes: etaMins,
          lastGpsUpdate: 'Just now',
        });
      },
      (err) => {
        console.warn('HTML5 Geolocation continuous watch error:', err.message);
        setGpsStatus('denied');
      },
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 10000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeJeepney.id, direction, updateJeepney]);

  return (
    <div className="max-w-md lg:max-w-5xl mx-auto px-3 sm:px-6 py-3 sm:py-5 space-y-3 sm:space-y-4 font-sans text-slate-900 dark:text-slate-100 pb-16">
      
      {/* Toast Notification when SOS is sent */}
      {sosSentToast && (
        <div className="fixed top-20 left-4 right-4 z-50 bg-rose-600 text-white p-3.5 rounded-2xl shadow-2xl flex items-center gap-3 animate-fade-in border border-rose-400">
          <AlertTriangle className="w-6 h-6 text-white animate-pulse shrink-0" />
          <div className="text-xs">
            <span className="font-bold block text-sm">Emergency Alert Sent</span>
            <span>Dispatch and passengers have received your vehicle location.</span>
          </div>
        </div>
      )}

      {/* Top Driver & Unit Identification Card (Compact 1-Row Responsive Header) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2.5 sm:p-3.5 shadow-sm transition-colors">
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          
          {/* Left: Unit Badge & Driver Identification */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
            <div className="h-9 min-w-[44px] sm:h-10 sm:min-w-[50px] px-2 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 flex items-center justify-center font-black font-mono text-xs sm:text-sm tracking-tight text-white shadow-xs shrink-0 whitespace-nowrap">
              {activeJeepney.jeepneyCode}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className="font-extrabold text-slate-900 dark:text-white text-xs sm:text-sm leading-tight truncate">
                  {activeDriverName}
                </h1>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 font-mono leading-tight mt-0.5 truncate">
                {currentDriver?.username ? `@${currentDriver.username}` : `Lic: ${activeLicense}`}
              </p>
            </div>
          </div>

          {/* Right: Duty Status Badge & Route Info */}
          <div className="text-right shrink-0 flex flex-col items-end justify-center pl-2 sm:pl-3 border-l border-slate-200/80 dark:border-slate-800">
            <button
              type="button"
              onClick={handleToggleDutyStatus}
              className={`px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all border whitespace-nowrap cursor-pointer shadow-xs ${
                activeDutyStatus === 'on_duty' 
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800 hover:bg-emerald-100' 
                  : 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800 hover:bg-amber-100'
              }`}
              title="Tap to toggle shift status"
            >
              {activeDutyStatus === 'on_duty' ? 'ON DUTY' : 'ON BREAK'}
            </button>
            <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono font-bold whitespace-nowrap flex items-center gap-1">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">PLMun</span>
              <span className="text-slate-400">⇄</span>
              <span>Alabang</span>
            </div>
          </div>
        </div>
      </div>

      {/* Live Navigation Map */}
      <div className="space-y-3.5 sm:space-y-4">
        {/* Grab Rider Map Component */}
        <DriverGrabMap
          activeJeepney={activeJeepney}
          terminals={terminals}
          stops={stops}
          direction={direction}
          isTripActive={isTripActive}
          onPassengerChange={handlePassengerChange}
          onToggleTrip={handleToggleTrip}
          onTriggerSos={handleTriggerEmergencySos}
          onTriggerHazard={() => setShowHazardModal(true)}
          otherJeepneys={jeepneys}
          activeDriverName={activeDriverName}
          activeLicense={activeLicense}
          activeDutyStatus={activeDutyStatus}
          onToggleDutyStatus={handleToggleDutyStatus}
          onEndShift={handleEndShift}
          onToggleDirection={() => setDirection(prev => prev === 'PLMun_to_Alabang' ? 'Alabang_to_PLMun' : 'PLMun_to_Alabang')}
          waitingCommuters={onlineCommuters}
        />

        {/* Live Waiting Passengers (Online Students & Faculty) Summary Strip */}
        <div className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs transition-all shadow-sm ${
          onlineCommuters.length > 0
            ? 'bg-emerald-50/90 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/80 text-emerald-950 dark:text-emerald-100'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
        }`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
              onlineCommuters.length > 0
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
            }`}>
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-extrabold uppercase tracking-wider text-xs flex items-center gap-2">
                <span>Waiting Passengers Online ({onlineCommuters.length})</span>
                {onlineCommuters.length > 0 && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {onlineCommuters.length === 0
                  ? 'No students or faculty currently waiting online along the corridor.'
                  : `${onlineCommuters.filter(c => c.commuterType === 'student').length} Student(s) • ${onlineCommuters.filter(c => c.commuterType === 'faculty').length} Faculty — tap user icons on map for stop & distance`}
              </div>
            </div>
          </div>

          {onlineCommuters.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 font-mono font-bold text-[11px] border border-emerald-200 dark:border-emerald-800">
                🎓 {onlineCommuters.filter(c => c.commuterType === 'student').length} Student
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-indigo-100 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200 font-mono font-bold text-[11px] border border-indigo-200 dark:border-indigo-800">
                👩‍🏫 {onlineCommuters.filter(c => c.commuterType === 'faculty').length} Faculty
              </span>
            </div>
          )}
        </div>

        {/* GPS Live Status Banner (Real Device GPS Only — Moves Only With Driver Movement) */}
        <div className={`p-3.5 sm:p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs transition-all shadow-sm ${
          gpsStatus === 'locked'
            ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-200 dark:border-emerald-800/80 text-emerald-900 dark:text-emerald-200' 
            : gpsStatus === 'acquiring'
            ? 'bg-amber-50 dark:bg-amber-950/70 border-amber-200 dark:border-amber-800/80 text-amber-900 dark:text-amber-200'
            : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/80 text-rose-900 dark:text-rose-200'
        }`}>
          <div className="flex items-center gap-3 min-w-0">
            <Radio className={`w-5 h-5 shrink-0 ${
              gpsStatus === 'locked' ? 'text-emerald-600 dark:text-emerald-400 animate-pulse' :
              gpsStatus === 'acquiring' ? 'text-amber-500 animate-spin' : 'text-rose-500'
            }`} />
            <div className="min-w-0">
              <div className="font-extrabold uppercase tracking-wider text-xs truncate">
                {gpsStatus === 'locked' ? 'Live Device GPS Online (Real Movement Tracking)' :
                 gpsStatus === 'acquiring' ? 'Acquiring Device GPS Location...' :
                 'Device GPS Blocked / Unavailable'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono">
                {gpsStatus === 'locked'
                  ? `Lat: ${activeJeepney.currentLat.toFixed(5)}°, Lng: ${activeJeepney.currentLng.toFixed(5)}° • ±${gpsAccuracy}m • Live`
                  : gpsStatus === 'acquiring'
                  ? 'Waiting for GPS sensor — jeepney moves only when you drive'
                  : 'Enable Location Services so your jeepney moves as you drive'}
              </div>
            </div>
          </div>

          {/* Refresh / Retry Live Device GPS Button */}
          <button
            onClick={() => {
              setGpsStatus('acquiring');
              if (typeof navigator !== 'undefined' && navigator.geolocation) {
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    const roundedAcc = Math.round(pos.coords.accuracy);
                    const speedKmh = pos.coords.speed !== null && !isNaN(pos.coords.speed) && pos.coords.speed > 0.3
                      ? Math.round(pos.coords.speed * 3.6)
                      : 0;
                    setGpsStatus('locked');
                    setGpsAccuracy(roundedAcc);
                    lastGpsFixRef.current = [pos.coords.latitude, pos.coords.longitude];
                    updateJeepney(activeJeepney.id, {
                      currentLat: pos.coords.latitude,
                      currentLng: pos.coords.longitude,
                      speedKmh: speedKmh,
                      heading: pos.coords.heading !== null && !isNaN(pos.coords.heading) ? pos.coords.heading : latestHeadingRef.current,
                      accuracyMeters: roundedAcc,
                      lastGpsUpdate: 'Just now'
                    });
                  },
                  () => setGpsStatus('denied'),
                  { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
                );
              } else {
                setGpsStatus('denied');
              }
            }}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition-all shadow-xs shrink-0 cursor-pointer ${
              gpsStatus === 'locked'
                ? 'bg-emerald-600 text-white border-emerald-500 hover:bg-emerald-700'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
            }`}
            title="Refresh live device GPS location"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>{gpsStatus === 'locked' ? 'Live GPS' : 'Retry GPS'}</span>
          </button>
        </div>

        {/* Emergency SOS Button (Driver-Friendly & Accessible) */}
        <div className="bg-rose-50 dark:bg-rose-950/60 border-2 border-rose-400 dark:border-rose-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors">
          <div className="flex items-center gap-3 text-center sm:text-left">
            <div className="w-12 h-12 rounded-2xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-md">
              <AlertOctagon className="w-7 h-7 animate-pulse" />
            </div>
            <div>
              <div className="text-sm sm:text-base font-black text-rose-900 dark:text-rose-100">
                Emergency SOS Help
              </div>
              <div className="text-xs text-rose-700 dark:text-rose-300 mt-0.5">
                Sends your vehicle location immediately to the terminal dispatch team.
              </div>
            </div>
          </div>

          <button
            onClick={handleTriggerEmergencySos}
            className="w-full sm:w-auto py-3.5 px-6 rounded-2xl text-sm font-black bg-rose-600 hover:bg-rose-700 active:scale-95 text-white shadow-xl shadow-rose-900/40 flex items-center justify-center gap-2 shrink-0 transition-all cursor-pointer ring-2 ring-rose-400"
          >
            <AlertOctagon className="w-5 h-5 animate-pulse" />
            <span>SEND EMERGENCY SOS</span>
          </button>
        </div>

        {/* Driver Shift Checklist & Terminal Hotline */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-4.5 text-xs text-slate-600 dark:text-slate-400 space-y-1.5 shadow-sm">
          <div className="flex items-center justify-between font-bold text-slate-900 dark:text-white">
            <span>Terminal Hotline:</span>
            <span className="font-mono text-emerald-600 dark:text-teal-400 font-bold text-xs sm:text-sm">0917-800-PLMUN</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Your vehicle location and speed are shared live with dispatch and passengers.
          </p>
        </div>
      </div>

      {/* Road Hazard Report Modal */}
      {showHazardModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl sm:rounded-3xl p-5 sm:p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-slate-900 dark:text-white text-sm sm:text-base flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500" />
                <span>Report Road Problem</span>
              </h3>
              <button 
                onClick={() => setShowHazardModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Select what is happening on the road for Unit <strong>{activeJeepney.jeepneyCode}</strong>:
            </p>

            <select
              value={hazardReason}
              onChange={(e) => setHazardReason(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 font-medium"
            >
              <option value="Heavy traffic jam along Manila South Road">Heavy traffic jam</option>
              <option value="Road works / Lane closed near Putatan Plaza">Road works / Lane closed</option>
              <option value="Car accident / Road blocked along route">Car accident / Road blocked</option>
              <option value="Flooding / Deep water along route">Flooding / High water</option>
              <option value="Flat tire / Engine breakdown">Flat tire / Engine breakdown</option>
            </select>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowHazardModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-xs sm:text-sm cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSendHazardAlert}
                className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs sm:text-sm shadow-md cursor-pointer transition-colors"
              >
                Send Alert
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

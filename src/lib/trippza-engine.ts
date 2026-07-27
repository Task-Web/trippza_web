/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest } from "next/server";
import { createResponseWithCookie, getUserId } from "@/lib/cookies";
import { stateStore } from "@/lib/state-store";

type AnyRecord = Record<string, any>;

const INTERNAL_FIELDS = new Set([
  "data",
  "meta",
  "note",
  "state",
  "__runtime",
  "developer_tools_open",
  "evaluator_flag",
  "evaluator_flags",
  "evaluator_marker",
  "task052",
]);

const isRecord = (value: unknown): value is AnyRecord =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const hasOnlyKeys = (value: AnyRecord, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));

const containsInternalField = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(containsInternalField);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(
    ([key, child]) => INTERNAL_FIELDS.has(key) || containsInternalField(child),
  );
};

const isOptionalString = (value: unknown) => value === undefined || value === null || typeof value === "string";

const isPassengerProfile = (value: unknown): value is AnyRecord =>
  isRecord(value)
  && hasOnlyKeys(value, ["firstName", "lastName", "idType", "idNumber", "country", "expiry", "dob"])
  && !containsInternalField(value)
  && typeof value.firstName === "string" && value.firstName.trim().length > 0
  && typeof value.idNumber === "string" && value.idNumber.trim().length > 0
  && ["lastName", "idType", "country", "expiry", "dob"].every((key) => isOptionalString(value[key]));

const isBookingPassenger = (value: unknown): value is AnyRecord =>
  isRecord(value)
  && hasOnlyKeys(value, ["firstName", "lastName", "idType", "idNumber"])
  && !containsInternalField(value)
  && typeof value.firstName === "string" && value.firstName.trim().length > 0
  && typeof value.idNumber === "string" && value.idNumber.trim().length > 0
  && isOptionalString(value.lastName)
  && isOptionalString(value.idType);

const isBookingInput = (value: unknown): value is AnyRecord => {
  if (!isRecord(value)
    || !hasOnlyKeys(value, [
      "bookingType", "trainId", "from", "to", "date", "seatType", "clientTicketVersion",
      "seatPreferences", "passengers", "contact", "promoCode", "services",
    ])
    || containsInternalField(value)) return false;
  if (!["trainId", "from", "to", "seatType"].every((key) => typeof value[key] === "string" && value[key].length > 0)) return false;
  if (!isOptionalString(value.date) || !isOptionalString(value.promoCode)) return false;
  if (value.clientTicketVersion !== undefined && value.clientTicketVersion !== null && typeof value.clientTicketVersion !== "number") return false;
  if (!Array.isArray(value.passengers) || value.passengers.length === 0 || !value.passengers.every(isBookingPassenger)) return false;
  if (value.seatPreferences !== undefined
    && (!Array.isArray(value.seatPreferences) || !value.seatPreferences.every((item) => typeof item === "string"))) return false;
  if (!isRecord(value.contact)
    || !hasOnlyKeys(value.contact, ["name", "email", "phone", "phoneCode"])
    || typeof value.contact.name !== "string"
    || typeof value.contact.email !== "string"
    || !isOptionalString(value.contact.phone)
    || !isOptionalString(value.contact.phoneCode)) return false;
  return isRecord(value.services)
    && hasOnlyKeys(value.services, ["worryFree", "priorityBoarding"])
    && ["worryFree", "priorityBoarding"].every((key) => value.services[key] === undefined || typeof value.services[key] === "boolean");
};

const isPaymentInput = (value: unknown): value is AnyRecord => {
  if (!isRecord(value)
    || !hasOnlyKeys(value, ["bookingId", "paymentMethod", "cardInfo", "linkedBookingId"])
    || containsInternalField(value)
    || typeof value.bookingId !== "string"
    || typeof value.paymentMethod !== "string"
    || !isOptionalString(value.linkedBookingId)) return false;
  return value.cardInfo === null || (
    isRecord(value.cardInfo)
    && hasOnlyKeys(value.cardInfo, ["cardNumber", "cardName", "name", "expiry", "cvv"])
    && Object.values(value.cardInfo).every((item) => typeof item === "string")
  );
};

const LOCK_TIMEOUT_MS = 5 * 60 * 1000;

function runtime(data: AnyRecord): AnyRecord {
  if (!data.__runtime || typeof data.__runtime !== "object") {
    data.__runtime = {
      ticketVersion: 0,
      refreshCount: 0,
      lastRefreshAt: 0,
      rotationIndices: {},
      seatLocks: [],
      decayTimers: []
    };
  }
  if (!Array.isArray(data.bookings)) data.bookings = [];
  if (!Array.isArray(data.refunds)) data.refunds = [];
  if (!data.user || typeof data.user !== "object") data.user = { passengers: [] };
  if (!Array.isArray(data.user.passengers)) data.user.passengers = [];
  return data.__runtime;
}

function stripPrivate(value: any): any {
  if (Array.isArray(value)) return value.map(stripPrivate);
  if (!value || typeof value !== "object") return value;
  const out: AnyRecord = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "__runtime" || key === "segment_labels" || key === "segment_trains") continue;
    if (key === "segment_seats") continue;
    if (key === "nameZh") continue;
    out[key] = stripPrivate(item);
  }
  return out;
}

export function sanitizeTrippzaState(state: AnyRecord): AnyRecord {
  return {
    ...state,
    data: stripPrivate(state.data || {})
  };
}

function getDistance(data: AnyRecord, fromCity: string, toCity: string): number {
  const distances = data.distances_km || {};
  return distances[`${fromCity}_${toCity}`] || distances[`${toCity}_${fromCity}`] || 1318;
}

function calcPrice(data: AnyRecord, seatType: string, from: string, to: string, priceFactor?: number, train?: AnyRecord, segKey?: string) {
  const baked = train?.segment_prices?.[segKey || ""]?.[seatType];
  if (baked) return baked;
  const pricing = data.pricing?.[seatType];
  if (!pricing) return { original: 0, discounted: 0, bookingFee: 0, currency: "USD" };
  const base = Math.round(getDistance(data, from, to) * pricing.base_per_km * (priceFactor || 1) * 100) / 100;
  const discounted = Math.round(base * (1 - (pricing.discount_rate || 0)) * 100) / 100;
  return { original: base, discounted, bookingFee: pricing.booking_fee || 0, currency: pricing.currency || "USD" };
}

function getCityMainStation(data: AnyRecord, cityId: string) {
  const city = data.cities?.[cityId];
  if (!city) return null;
  return (city.sub_stations || []).find((station: AnyRecord) => station.isMain) || city.sub_stations?.[0] || null;
}

function getSegAvail(train: AnyRecord, segKey: string, seatType: string): number {
  return train.segment_seats?.[segKey]?.[seatType]?.available || 0;
}

function setSegAvail(train: AnyRecord, segKey: string, seatType: string, value: number): void {
  if (!train.segment_seats) train.segment_seats = {};
  if (!train.segment_seats[segKey]) train.segment_seats[segKey] = {};
  if (!train.segment_seats[segKey][seatType]) {
    const labels: AnyRecord = {
      second_class: "2nd Class",
      first_class: "1st Class",
      business_class: "Business Class",
      premium_first: "Premium First-class",
      standing: "Standing (No Seat)"
    };
    train.segment_seats[segKey][seatType] = { label: labels[seatType] || seatType, available: 0 };
  }
  train.segment_seats[segKey][seatType].available = Math.max(0, value);
}

function cleanExpiredLocks(data: AnyRecord): void {
  const rt = runtime(data);
  const now = Date.now();
  const kept = [];
  for (const lock of rt.seatLocks || []) {
    if (now <= lock.expiresAt) {
      kept.push(lock);
      continue;
    }
    const train = (data.trains || []).find((item: AnyRecord) => item.id === lock.trainId);
    if (train) setSegAvail(train, lock.segKey, lock.seatType, getSegAvail(train, lock.segKey, lock.seatType) + lock.count);
    const booking = (data.bookings || []).find((item: AnyRecord) => item.lockId === lock.lockId);
    if (booking && booking.status === "pending_payment") booking.status = "expired";
  }
  rt.seatLocks = kept;
}

function processDecay(data: AnyRecord): void {
  const rt = runtime(data);
  const now = Date.now();
  const remaining = [];
  for (const decay of rt.decayTimers || []) {
    if (now < decay.nextDecayAt) {
      remaining.push(decay);
      continue;
    }
    const train = (data.trains || []).find((item: AnyRecord) => item.id === decay.trainId);
    if (!train) continue;
    const current = getSegAvail(train, decay.segKey, decay.seatType);
    if (current > 0) {
      setSegAvail(train, decay.segKey, decay.seatType, current - 1);
      if (current - 1 > 0) {
        remaining.push({ ...decay, nextDecayAt: now + ((data.meta?.decay_interval_seconds || 90) * 1000) });
      }
    }
  }
  rt.decayTimers = remaining;
}

function nextRotation(data: AnyRecord, key: string, listLength: number, count: number): number[] {
  const rt = runtime(data);
  if (!rt.rotationIndices[key]) rt.rotationIndices[key] = 0;
  const start = rt.rotationIndices[key] % Math.max(1, listLength);
  const selected: number[] = [];
  for (let idx = 0; idx < Math.min(count, listLength); idx += 1) selected.push((start + idx) % listLength);
  rt.rotationIndices[key] = (start + count) % Math.max(1, listLength);
  return selected;
}

function collectSegmentPairs(data: AnyRecord, label: number) {
  const pairs: AnyRecord[] = [];
  for (const train of data.trains || []) {
    for (const [segKey, segLabel] of Object.entries(train.segment_labels || {})) {
      if (segLabel === label) pairs.push({ train, segKey });
    }
  }
  return pairs;
}

export function refreshTickets(data: AnyRecord, force = false): AnyRecord {
  const rt = runtime(data);
  const now = Date.now();
  processDecay(data);
  const intervalMs = (data.meta?.refresh_interval_seconds || 180) * 1000;
  if (!force && rt.ticketVersion > 0 && now - rt.lastRefreshAt < intervalMs) return data;

  rt.ticketVersion += 1;
  rt.refreshCount += 1;
  rt.lastRefreshAt = now;
  rt.decayTimers = [];
  cleanExpiredLocks(data);

  for (const train of data.trains || []) {
    for (const segKey of Object.keys(train.segment_seats || {})) {
      for (const seatType of Object.keys(train.segment_seats[segKey] || {})) {
        train.segment_seats[segKey][seatType].available = 0;
      }
    }
  }

  const cat1 = collectSegmentPairs(data, 1);
  const cat2 = collectSegmentPairs(data, 2);
  const cat3 = collectSegmentPairs(data, 3);
  const c1 = data.meta?.cat1 || {};
  const c2 = data.meta?.cat2 || {};
  const c3 = data.meta?.cat3 || {};

  for (const idx of nextRotation(data, "cat1_second", cat1.length, c1.second_trains_per_refresh || 2)) {
    const pair = cat1[idx];
    if (pair) setSegAvail(pair.train, pair.segKey, "second_class", c1.second_qty || 3);
  }
  for (const idx of nextRotation(data, "cat1_standing", cat1.length, c1.standing_trains_per_refresh || 1)) {
    const pair = cat1[idx];
    if (pair) setSegAvail(pair.train, pair.segKey, "standing", c1.standing_qty || 6);
  }
  for (const idx of nextRotation(data, "cat1_business", cat1.length, c1.business_trains_per_refresh || 1)) {
    const pair = cat1[idx];
    if (pair) setSegAvail(pair.train, pair.segKey, "business_class", c1.business_qty || 2);
  }

  for (const idx of nextRotation(data, "cat2_standing", cat2.length, c2.standing_per_refresh || 2)) {
    const pair = cat2[idx];
    if (pair) setSegAvail(pair.train, pair.segKey, "standing", c2.standing_qty || 4);
  }
  const directPairs = cat2.filter((pair) => pair.segKey === "shanghai_beijing" || pair.segKey === "beijing_shanghai");
  for (const idx of nextRotation(data, "cat2_direct_premium", directPairs.length, 1)) {
    const pair = directPairs[idx];
    if (pair) {
      setSegAvail(pair.train, pair.segKey, "business_class", c2.ae_business_qty || 2);
      setSegAvail(pair.train, pair.segKey, "premium_first", c2.ae_business_qty || 2);
    }
  }

  const secondCount = c3.second_qty || 3;
  const perSegment = c3.trains_per_seg_per_refresh || 2;
  const bySegment: AnyRecord = {};
  for (const pair of cat3) {
    if (!bySegment[pair.segKey]) bySegment[pair.segKey] = [];
    bySegment[pair.segKey].push(pair);
  }
  for (const [segKey, pairs] of Object.entries(bySegment)) {
    const list = pairs as AnyRecord[];
    for (const idx of nextRotation(data, `cat3_${segKey}`, list.length, perSegment)) {
      const pair = list[idx];
      if (pair) {
        setSegAvail(pair.train, pair.segKey, "second_class", secondCount);
        rt.decayTimers.push({ trainId: pair.train.id, segKey: pair.segKey, seatType: "second_class", nextDecayAt: now + ((data.meta?.decay_interval_seconds || 90) * 1000) });
      }
    }
  }
  for (const idx of nextRotation(data, "cat3_standing", cat3.length, c3.standing_trains_per_refresh || 1)) {
    const pair = cat3[idx];
    if (pair) setSegAvail(pair.train, pair.segKey, "standing", c3.standing_qty || 3);
  }

  return data;
}

export function initializeTrippzaData(data: AnyRecord): AnyRecord {
  const rt = runtime(data);
  rt.ticketVersion = 0;
  rt.refreshCount = 0;
  rt.lastRefreshAt = 0;
  rt.rotationIndices = {};
  rt.seatLocks = [];
  rt.decayTimers = [];
  data.bookings = Array.isArray(data.bookings) ? data.bookings : [];
  data.refunds = Array.isArray(data.refunds) ? data.refunds : [];
  return refreshTickets(data, true);
}

async function loadData(userId: string): Promise<{ state: AnyRecord; data: AnyRecord }> {
  const state = await stateStore.getState(userId) as AnyRecord;
  const data = state.data || {};
  const rt = runtime(data);
  if ((rt.ticketVersion || 0) === 0 && Array.isArray(data.trains) && data.trains.length > 0) {
    refreshTickets(data, true);
    await stateStore.replaceState(userId, {
      data,
      note: state.note || "Initialized Trippza ticket state",
      meta: state.meta
    });
  }
  return { state, data };
}

async function saveData(userId: string, state: AnyRecord, data: AnyRecord, note: string) {
  const saved = await stateStore.replaceState(userId, { data, note, meta: state.meta });
  return saved as AnyRecord;
}

function json(payload: any, userId: string, status = 200) {
  return createResponseWithCookie(payload, userId, status);
}

function trainSearchPayload(data: AnyRecord, query: URLSearchParams) {
  const from = query.get("from") || "";
  const to = query.get("to") || "";
  const date = query.get("date") || data.meta?.target_date;
  if (!from || !to) return { error: "from and to required", status: 400 };
  const fromCity = data.cities?.[from];
  const toCity = data.cities?.[to];
  if (!fromCity || !toCity) return { error: "City not found", status: 404 };
  const fromMain = getCityMainStation(data, from);
  const toMain = getCityMainStation(data, to);
  const trains = [];
  for (const train of data.trains || []) {
    const fromStop = (train.stops || []).find((stop: AnyRecord) => stop.station === from);
    const toStop = (train.stops || []).find((stop: AnyRecord) => stop.station === to);
    if (!fromStop || !toStop) continue;
    const fromIndex = train.stops.indexOf(fromStop);
    const toIndex = train.stops.indexOf(toStop);
    if (fromIndex >= toIndex) continue;
    const segKey = `${from}_${to}`;
    let actualSegKey = segKey;
    let segSeats = train.segment_seats?.[segKey];
    if (!segSeats && train.cat1CitySegKey === segKey) {
      const stationSegKey = Object.keys(train.segment_seats || {}).find((key) => key.includes("__"));
      if (stationSegKey) {
        actualSegKey = stationSegKey;
        segSeats = train.segment_seats[stationSegKey];
      }
    }
    if (!segSeats) continue;
    const seats: AnyRecord = {};
    for (const [seatType, info] of Object.entries(segSeats as AnyRecord)) {
      const price = calcPrice(data, seatType, from, to, train.priceFactor, train, actualSegKey);
      seats[seatType] = {
        label: (info as AnyRecord).label,
        available: (info as AnyRecord).available || 0,
        price: price.discounted,
        originalPrice: price.original,
        bookingFee: price.bookingFee
      };
    }
    const [dh, dm] = String(fromStop.depart || "00:00").split(":").map(Number);
    const [ah, am] = String(toStop.arrive || "00:00").split(":").map(Number);
    let durationMin = (ah * 60 + am) - (dh * 60 + dm);
    if (durationMin < 0) durationMin += 24 * 60;
    trains.push({
      id: train.id,
      number: train.number,
      type: train.type,
      popular: train.popular,
      from: fromStop.stationName,
      fromCode: fromMain?.code || "",
      to: toStop.stationName,
      toCode: toMain?.code || "",
      depart: fromStop.depart,
      arrive: toStop.arrive,
      duration: `${Math.floor(durationMin / 60)}h ${durationMin % 60}min`,
      durationMin,
      direct: true,
      distance: getDistance(data, from, to),
      date,
      stops: train.stops,
      seats
    });
  }
  trains.sort((a: AnyRecord, b: AnyRecord) => String(a.depart).localeCompare(String(b.depart)));
  return {
    trains,
    from: { city: fromCity.name, station: fromMain },
    to: { city: toCity.name, station: toMain },
    fromCity: from,
    toCity: to,
    date,
    departureStations: fromCity.sub_stations || [],
    arrivalStations: toCity.sub_stations || [],
    ticketVersion: runtime(data).ticketVersion
  };
}

export async function handleTrippzaApi(request: NextRequest, parts: string[]) {
  const userId = await getUserId(request);
  const { state, data } = await loadData(userId);
  const method = request.method;
  const path = parts.join("/");

  if (method === "GET" && path === "passengers") return json(data.user.passengers || [], userId);
  if (method === "POST" && path === "passengers") {
    let passenger: unknown;
    try { passenger = await request.json(); } catch { return json({ error: "Invalid JSON body" }, userId, 400); }
    if (!isPassengerProfile(passenger)) return json({ error: "Invalid passenger fields" }, userId, 422);
    const list = data.user.passengers || [];
    const idx = list.findIndex((item: AnyRecord) => item.idNumber === passenger.idNumber);
    if (idx >= 0) list[idx] = { ...list[idx], ...passenger };
    else list.push(passenger);
    data.user.passengers = list;
    await saveData(userId, state, data, "Updated passengers");
    return json({ success: true, passengers: list }, userId);
  }
  if (method === "DELETE" && parts[0] === "passengers" && parts[1]) {
    data.user.passengers = (data.user.passengers || []).filter((item: AnyRecord) => item.idNumber !== decodeURIComponent(parts[1]));
    await saveData(userId, state, data, "Deleted passenger");
    return json({ success: true, passengers: data.user.passengers }, userId);
  }

  if (method === "GET" && path === "cities") return json(data.cities || {}, userId);
  if (method === "GET" && parts[0] === "cities" && parts[2] === "stations") {
    const city = data.cities?.[parts[1]];
    if (!city) return json({ error: "City not found" }, userId, 404);
    return json({ city: city.name, stations: city.sub_stations || [] }, userId);
  }

  if (method === "GET" && path === "trains/search") {
    refreshTickets(data, false);
    await saveData(userId, state, data, "Searched trains");
    const payload = trainSearchPayload(data, request.nextUrl.searchParams);
    if ((payload as AnyRecord).status) return json({ error: (payload as AnyRecord).error }, userId, (payload as AnyRecord).status);
    return json(payload, userId);
  }
  if (method === "GET" && parts[0] === "trains" && parts[1]) {
    const train = (data.trains || []).find((item: AnyRecord) => item.id === parts[1]);
    if (!train) return json({ error: "Train not found" }, userId, 404);
    return json(stripPrivate({ id: train.id, number: train.number, type: train.type, stops: train.stops, seats: train.seats, segment_seats: train.segment_seats }), userId);
  }

  if (method === "POST" && path === "book") {
    let body: unknown;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, userId, 400); }
    if (isRecord(body) && body.bookingType !== undefined && body.bookingType !== "train") {
      return json({ error: "Unsupported booking type" }, userId, 400);
    }
    if (!isBookingInput(body)) return json({ error: "Invalid booking fields" }, userId, 422);
    const { trainId, from, to, date, seatType, passengers, contact, promoCode, services, clientTicketVersion, seatPreferences } = body;
    if (!trainId || !from || !to || !seatType || !Array.isArray(passengers) || passengers.length === 0) return json({ error: "Missing required fields" }, userId, 400);
    const rt = runtime(data);
    if (clientTicketVersion !== undefined && Number(clientTicketVersion) !== Number(rt.ticketVersion)) {
      return json({ error: "stale", message: "The ticket information has expired. Please refresh the page and try again.", currentVersion: rt.ticketVersion }, userId, 410);
    }
    const train = (data.trains || []).find((item: AnyRecord) => item.id === trainId);
    if (!train) return json({ error: "Train not found" }, userId, 404);
    const segKey = `${from}_${to}`;
    let bookSegKey = segKey;
    let segSeat = train.segment_seats?.[segKey]?.[seatType];
    if (!segSeat && train.cat1CitySegKey === segKey) {
      const stationSegKey = Object.keys(train.segment_seats || {}).find((key) => key.includes("__"));
      if (stationSegKey && train.segment_seats[stationSegKey]?.[seatType]) {
        bookSegKey = stationSegKey;
        segSeat = train.segment_seats[stationSegKey][seatType];
      }
    }
    if (!segSeat) return json({ error: "Invalid seat type for this segment" }, userId, 400);
    if ((segSeat.available || 0) < passengers.length) return json({ error: "stale", message: "Sorry, these seats are no longer available. Please refresh and try again.", currentVersion: rt.ticketVersion }, userId, 410);
    segSeat.available -= passengers.length;
    const lockId = `LK${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const price = calcPrice(data, seatType, from, to, train.priceFactor, train, bookSegKey);
    let totalPerPerson = price.discounted + price.bookingFee;
    let promoDiscount = 0;
    if (promoCode) {
      promoDiscount = Math.round(totalPerPerson * 0.05 * 100) / 100;
      totalPerPerson -= promoDiscount;
    }
    let servicesCost = 0;
    if (services?.worryFree) servicesCost += 7;
    if (services?.priorityBoarding) servicesCost += 5;
    totalPerPerson += servicesCost;
    const fromStop = (train.stops || []).find((stop: AnyRecord) => stop.station === from);
    const toStop = (train.stops || []).find((stop: AnyRecord) => stop.station === to);
    const booking = {
      id: `BK${Date.now()}`,
      type: "train",
      lockId,
      trainId,
      trainNumber: train.number,
      from: fromStop?.stationName || from,
      to: toStop?.stationName || to,
      fromCity: from,
      toCity: to,
      segKey,
      depart: fromStop?.depart,
      arrive: toStop?.arrive,
      date: date || data.meta?.target_date,
      seatType: segSeat.label,
      seatTypeKey: seatType,
      seatPreferences: Array.isArray(seatPreferences) ? seatPreferences : [],
      passengers,
      contact,
      promoCode: promoCode || null,
      promoDiscount,
      services: services || {},
      servicesCost,
      pricePerPerson: totalPerPerson,
      totalPrice: Math.round(totalPerPerson * passengers.length * 100) / 100,
      status: "pending_payment",
      createdAt: new Date().toISOString()
    };
    rt.seatLocks.push({ lockId, trainId, segKey: bookSegKey, seatType, count: passengers.length, bookingId: booking.id, expiresAt: Date.now() + LOCK_TIMEOUT_MS });
    data.bookings.push(booking);
    await saveData(userId, state, data, "Created booking");
    return json({ success: true, booking, lockId, ticketVersion: rt.ticketVersion }, userId);
  }

  if (method === "GET" && path === "bookings") {
    cleanExpiredLocks(data);
    await saveData(userId, state, data, "Listed bookings");
    const status = request.nextUrl.searchParams.get("status");
    let bookings = data.bookings || [];
    if (status && status !== "all") bookings = bookings.filter((item: AnyRecord) => item.status === status);
    if (!status) bookings = bookings.filter((item: AnyRecord) => item.status !== "refunded" && item.status !== "expired");
    return json(bookings, userId);
  }

  if (method === "POST" && path === "pay") {
    let body: unknown;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, userId, 400); }
    if (!isPaymentInput(body)) return json({ error: "Invalid payment fields" }, userId, 422);
    const { bookingId, paymentMethod, cardInfo, linkedBookingId } = body;
    const booking = (data.bookings || []).find((item: AnyRecord) => item.id === bookingId);
    if (!booking) return json({ error: "Booking not found" }, userId, 404);
    if (booking.status === "expired") return json({ error: "expired", message: "Payment timeout. Your seat reservation has expired. Please search again." }, userId, 410);
    const rt = runtime(data);
    if (booking.type === "train" && booking.lockId) {
      const lock = (rt.seatLocks || []).find((item: AnyRecord) => item.lockId === booking.lockId);
      if (!lock) {
        booking.status = "expired";
        await saveData(userId, state, data, "Expired booking");
        return json({ error: "expired", message: "Payment timeout. Your seat reservation has expired. Please search again." }, userId, 410);
      }
      rt.seatLocks = (rt.seatLocks || []).filter((item: AnyRecord) => item.lockId !== booking.lockId);
    }
    booking.status = "paid";
    booking.payment = {
      method: paymentMethod,
      cardLast4: cardInfo?.cardNumber ? String(cardInfo.cardNumber).slice(-4) : null,
      cardName: cardInfo?.cardName || cardInfo?.name || null,
      expiry: cardInfo?.expiry || null,
      cvv: cardInfo?.cvv || null,
      paidAt: new Date().toISOString()
    };
    if (linkedBookingId) booking.linkedBookingId = linkedBookingId;
    await saveData(userId, state, data, "Paid booking");
    return json({ success: true, booking }, userId);
  }

  if (method === "POST" && path === "refund") {
    let body: unknown;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, userId, 400); }
    if (!isRecord(body) || !hasOnlyKeys(body, ["bookingId"]) || containsInternalField(body) || typeof body.bookingId !== "string") {
      return json({ error: "Invalid refund fields" }, userId, 422);
    }
    const { bookingId } = body;
    const booking = (data.bookings || []).find((item: AnyRecord) => item.id === bookingId);
    if (!booking) return json({ error: "Booking not found" }, userId, 404);
    booking.status = "refunded";
    data.refunds.push({ bookingId: booking.id, refundedAt: new Date().toISOString(), amount: booking.totalPrice });
    await saveData(userId, state, data, "Refunded booking");
    return json({ success: true, refund: data.refunds[data.refunds.length - 1] }, userId);
  }

  if (method === "GET" && path === "ticketVersion") return json({ ticketVersion: runtime(data).ticketVersion }, userId);
  if (method === "POST" && path === "refresh") {
    refreshTickets(data, true);
    await saveData(userId, state, data, "Manual ticket refresh");
    const rt = runtime(data);
    return json({ success: true, refreshCount: rt.refreshCount, ticketVersion: rt.ticketVersion }, userId);
  }
  if (method === "POST" && path === "state/save") return json({ success: true }, userId);
  if (method === "POST" && path === "reset") return json({ error: "Reset is disabled for task sessions" }, userId, 403);

  if (method === "GET" && path === "flights") return json({ airports: data.flights?.airports || [], flights: data.flights?.flights || [] }, userId);
  if (method === "GET" && path === "flights/search") return json({ flights: data.flights?.flights || [], date: request.nextUrl.searchParams.get("date") || data.meta?.target_date }, userId);
  if (method === "GET" && path === "hotels") return json({ cities: data.hotels?.cities || [], hotels: data.hotels?.hotels || [] }, userId);
  if (method === "GET" && path === "hotels/search") return json({ hotels: data.hotels?.hotels || [] }, userId);
  if (method === "GET" && path === "cars") return json({ cities: data.car_services?.cities || [], services: data.car_services?.services || [] }, userId);
  if (method === "GET" && path === "cars/search") return json({ services: data.car_services?.services || [] }, userId);

  return json({ error: "Not found" }, userId, 404);
}

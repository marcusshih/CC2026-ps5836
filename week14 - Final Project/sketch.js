const transitURL = "https://api.transitous.org/api/v6/plan";
const stationURL = "https://data.ny.gov/resource/39hk-dx4f.json?$limit=2000";
let stations = null;

let locations = [
  { name: "370 Jay St", lat: 40.692804, lon: -73.987731 },
  { name: "Marcy Ave", lat: 40.69511, lon: -73.9493 },
  { name: "NYU Tandon", lat: 40.6921, lon: -73.9877 },
  { name: "Times Square", lat: 40.758, lon: -73.9855 },
  {
    name: "Empire State Building",
    lat: 40.74809,
    lon: -73.98565,
  },
  {
    name: "Central Park",
    lat: 40.76813,
    lon: -73.98189,
  },
  {
    name: "Brooklyn Bridge",
    lat: 40.69607,
    lon: -73.98988,
  },
];
let start = locations[0];
let destination = locations[3];
const initialSpeed = 105; //trip seconds per real second
const maximumSpeed = 500;
let speed = initialSpeed;
let accelerationTime = 0; // play time without pause or barrier hold
let standardColor = "#FFFFFF";
let accessibleColor = "#FEBE02";

// api search limits, street time in seconds
let accessTimeLimit = 1800;
let surfaceTimeLimit = 7200;
let journeyTimeLimit = 240; //minutes, includes waiting
let streetMatchLimit = 50; // meters
let surfaceGapLimit = 350; // max gap for walking points only
let connectionLimit = 120;

let cityMap;
let mapReady = false;
let dataReady = false;
let loading = false;
let standardRoute = null;
let accessibleRoute = null;
let alternativeRoute = null;
let journeyStartTime;
let barrier = null;
let barrierReached = false;
let elapsed = 0;
let totalDuration = 0;
let playing = false;
let routeMessage = "";

const mapPadding = { top: 40, bottom: 40, left: 320, right: 40 };
let cameraOverviewUntil = 0;
let cameraBarrierUntil = 0;
let cameraBarrierFocused = false;
const barrierDuration = 2000;

function setup() {
  initializePreQuiz();
  let canvas = createCanvas(windowWidth, windowHeight);
  canvas.attribute("aria-hidden", "true");
  pixelDensity(2);
  textFont("Roboto Condensed");
  setText("playbackSpeed", "×" + speed);
  document.getElementById("go").onclick = changeJourney;
  for (let id of ["from", "to"]) {
    document.getElementById(id).onchange = hideStatus;
  }
  document.getElementById("replay").onclick = function () {
    if (dataReady && !loading) restartJourney();
  };
  document.getElementById("pause").onclick = function () {
    if (!dataReady || loading) return;
    if (elapsed >= totalDuration) return restartJourney();
    playing = !playing;
    if (playing) setText("pause", "Pause");
    else setText("pause", "Resume");
    updateTimers();
  };
  createMap();
}

function createMap() {
  cityMap = new maplibregl.Map({
    container: "map",
    style: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
    center: [-73.973, 40.727],
    zoom: 11.7,
    minZoom: 9,
    maxZoom: 17,
    interactive: false,
    attributionControl: { compact: true },
  });
  cityMap.on("load", function () {
    mapReady = true;
    updateControls();
    hideStatus();
  });
  cityMap.on("error", function () {
    if (!mapReady)
      showStatus("Map unavailable. Check your connection and reload.");
  });
}

// choose places

function changeJourney() {
  if (loading || !mapReady) return;
  let fromIndex = Number(document.getElementById("from").value);
  let from = locations[fromIndex];
  let toIndex = Number(document.getElementById("to").value);
  let to = locations[toIndex];
  if (geoDistance([from.lon, from.lat], [to.lon, to.lat]) < 10) {
    showStatus("Choose two different locations.");
    return;
  }
  start = from;
  destination = to;
  loadJourney();
}

//get data

async function fetchJSON(url, timeout = 20000) {
  let response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

async function loadJourney() {
  // clear old trip before loading
  loading = true;
  dataReady = false;
  playing = false;
  elapsed = 0;
  speed = initialSpeed;
  accelerationTime = 0;
  setText("playbackSpeed", "×" + speed);
  standardRoute = null;
  accessibleRoute = null;
  alternativeRoute = null;
  barrier = null;
  cityMap.stop();
  hideNotice();
  updateControls();
  setText("gap", "—");
  for (let id of ["standardTime", "accessibleTime"]) setText(id, "00:00");
  for (let id of ["standardTotal", "accessibleTotal"]) setText(id, "Loading");
  setText("progressLabel", "Loading journey…");
  document.getElementById("progress").value = 0;
  // reuse station info after first load
  if (!stations) {
    showStatus("Checking station accessibility…");
    try {
      let data = await fetchJSON(stationURL);
      if (Array.isArray(data) && data.length) stations = data;
    } catch (error) {
      stations = null; //no info means unknown
    }
  }
  showStatus("Finding original route…");
  // same start time for both ppl, api uses whole minutes
  journeyStartTime = Math.ceil(Date.now() / 60000) * 60000;
  standardRoute = await searchRoutes(start, destination, journeyStartTime);
  if (!standardRoute) {
    loading = false;
    for (let id of ["standardTotal", "accessibleTotal"])
      setText(id, "Unavailable");
    setText("progressLabel", "Journey unavailable");
    showStatus(routeMessage);
    updateControls();
    return;
  }
  // both ppl share route until barrier
  accessibleRoute = standardRoute;
  barrier = findFirstBarrier(standardRoute);
  if (barrier) {
    showStatus("Finding a bus or surface alternative…");
    let origin = { lat: barrier.lat, lon: barrier.lon };
    //try bus or walking from barrier pos
    alternativeRoute = await searchRoutes(
      origin,
      destination,
      Math.ceil(barrier.timestamp / 1000) * 1000,
      true
    );
    accessibleRoute = combineRoutes(standardRoute, alternativeRoute, barrier);
  }
  loading = false;
  dataReady = true;
  hideStatus();
  updateControls();
  restartJourney();
}

// pick route, try bus first for alternative

async function searchRoutes(origin, target, timestamp, busOnly = false) {
  let transitModes = "SUBWAY,BUS";
  let directTime = accessTimeLimit;
  if (busOnly) {
    transitModes = "BUS";
    directTime = surfaceTimeLimit;
  }
  let params = new URLSearchParams({
    fromPlace: origin.lat + "," + origin.lon,
    toPlace: target.lat + "," + target.lon,
    time: new Date(timestamp).toISOString().slice(0, 19) + "Z",
    transitModes: transitModes,
    directModes: "WALK",
    preTransitModes: "WALK",
    postTransitModes: "WALK",
    detailedLegs: true,
    detailedTransfers: true,
    useRoutedTransfers: true,
    maxMatchingDistance: streetMatchLimit,
    maxTravelTime: journeyTimeLimit,
    timetableView: true,
    numItineraries: 3,
    maxItineraries: 5,
    maxPreTransitTime: accessTimeLimit,
    maxPostTransitTime: accessTimeLimit,
    maxDirectTime: directTime,
  });
  try {
    let data = await fetchJSON(transitURL + "?" + params, 30000);
    if (
      !data ||
      !Array.isArray(data.itineraries) ||
      !Array.isArray(data.direct)
    )
      throw new Error("Unexpected Transitous response");
    let candidates = data.itineraries.concat(data.direct);
    let surface = null;
    for (let candidate of candidates) {
      let route = prepareRoute(candidate, origin, target, timestamp);
      if (!route) continue;
      if (!busOnly) return route;
      if (routeHasMode(route, "SUBWAY")) continue;
      if (routeHasMode(route, "BUS")) return route;
      if (!surface) surface = route;
    }
    if (surface) return surface;
    routeMessage =
      "No suitable Transitous route within the search limits. Returned geometry or times may be unavailable.";
  } catch (error) {
    routeMessage = "Route request failed. " + error.message + ". Retry GO.";
  }
  return null;
}

// keep api route, skip broken paths or times
function prepareRoute(data, origin, target, timestamp) {
  if (
    !validPoint([origin.lon, origin.lat]) ||
    !validPoint([target.lon, target.lat])
  )
    return null;
  if (!data || !Array.isArray(data.legs) || !data.legs.length) return null;
  let startTime = Date.parse(data.startTime);
  let endTime = Date.parse(data.endTime);
  if (
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    startTime < timestamp ||
    endTime <= timestamp
  )
    return null;
  if (endTime - timestamp > journeyTimeLimit * 60000) return null;
  let route = {
    endTime: endTime,
    duration: (endTime - timestamp) / 1000,
    legs: [],
  };
  let previousEnd = timestamp;
  let previousPoint = [origin.lon, origin.lat];
  for (let raw of data.legs) {
    if (!raw || raw.cancelled || !raw.from || !raw.to) return null;
    let mode = raw.mode;
    if (raw.mode === "SUBWAY" || Number(raw.routeType) === 1) mode = "SUBWAY";
    else if (raw.mode === "BUS" || Number(raw.routeType) === 3) mode = "BUS";
    if (mode !== "WALK" && mode !== "SUBWAY" && mode !== "BUS") return null;
    let geometry = raw.legGeometry;
    if (!geometry || typeof geometry.points !== "string") return null;
    let leg = {
      mode: mode,
      routeShortName: raw.routeShortName || raw.route || "",
      from: raw.from,
      to: raw.to,
      startTime: Date.parse(raw.startTime),
      endTime: Date.parse(raw.endTime),
      points: decodePolyline(geometry.points, geometry.precision),
      distances: [0],
      totalDistance: 0,
    };
    if (!Number.isFinite(leg.startTime) || !Number.isFinite(leg.endTime))
      return null;
    if (leg.startTime < previousEnd || leg.endTime < leg.startTime) return null;
    if (!checkGeometry(leg, previousPoint)) return null;
    //save distance along path for moving dots
    for (let i = 1; i < leg.points.length; i++) {
      leg.totalDistance += geoDistance(leg.points[i - 1], leg.points[i]);
      leg.distances.push(leg.totalDistance);
    }
    if (leg.totalDistance === 0 && raw.distance > connectionLimit) return null;
    route.legs.push(leg);
    previousPoint = leg.points[leg.points.length - 1];
    previousEnd = leg.endTime;
  }
  if (
    geoDistance(previousPoint, [target.lon, target.lat]) > connectionLimit ||
    endTime !== previousEnd
  )
    return null;
  return route;
}

function checkGeometry(leg, previousPoint) {
  if (leg.points.length < 2) return false;
  if (
    !validPoint([leg.from.lon, leg.from.lat]) ||
    !validPoint([leg.to.lon, leg.to.lat])
  )
    return false;
  for (let i = 0; i < leg.points.length; i++) {
    if (!validPoint(leg.points[i])) return false;
    if (
      i > 0 &&
      leg.mode === "WALK" &&
      geoDistance(leg.points[i - 1], leg.points[i]) > surfaceGapLimit
    )
      return false;
  }
  let first = leg.points[0];
  let last = leg.points[leg.points.length - 1];
  return (
    geoDistance(first, [leg.from.lon, leg.from.lat]) <= connectionLimit &&
    geoDistance(last, [leg.to.lon, leg.to.lat]) <= connectionLimit &&
    geoDistance(previousPoint, first) <= connectionLimit
  );
}

// check station and find alternative

function stationBarrierTitle(stop) {
  if (!stations || !stop) return "Accessibility Unknown";
  // match station id, keep n or s for direction
  let platformId = String(stop.stopId || stop.parentId || "")
    .split("_")
    .pop()
    .split(":")
    .pop()
    .toUpperCase();
  let stationId = platformId.replace(/[NS]$/, "");
  let station = null;
  for (let row of stations) {
    if (String(row.gtfs_stop_id).toUpperCase() !== stationId) continue;
    if (station) return "Accessibility Unknown"; //more than one match
    station = row;
  }
  if (!station) return "Accessibility Unknown";
  let ada = String(station.ada);
  if (ada === "0") return "Station Not Accessible";
  if (ada === "2") {
    let directionAccess;
    if (platformId.endsWith("N")) directionAccess = station.ada_northbound;
    if (platformId.endsWith("S")) directionAccess = station.ada_southbound;
    if (String(directionAccess) === "0") return "Station Not Accessible";
    if (String(directionAccess) !== "1") return "Accessibility Unknown";
  } else if (ada !== "1") return "Accessibility Unknown";
  // ele down is our simulation, not live info
  return "Elevators Down (Simulation)";
}

function findFirstBarrier(route) {
  for (let i = 0; i < route.legs.length; i++) {
    let leg = route.legs[i];
    if (leg.mode !== "SUBWAY") continue;
    // stop before subway, keep finished parts
    let previous = route.legs[i - 1];
    let timestamp = journeyStartTime;
    let point = [start.lon, start.lat];
    if (previous) {
      timestamp = previous.endTime;
      point = previous.points[previous.points.length - 1];
    }
    return {
      title: stationBarrierTitle(leg.from),
      problemStation: leg.from.name,
      lat: point[1],
      lon: point[0],
      affectedLat: leg.from.lat,
      affectedLon: leg.from.lon,
      legIndex: i,
      timestamp: timestamp,
      time: (timestamp - journeyStartTime) / 1000,
    };
  }
  return null;
}

function combineRoutes(original, alternative, problem) {
  //keep finished parts, add new route after barrier
  let endTime = problem.timestamp;
  if (alternative) endTime = alternative.endTime;
  let legs = original.legs.slice(0, problem.legIndex);
  if (alternative) legs = legs.concat(alternative.legs);
  return {
    endTime: endTime,
    duration: (endTime - journeyStartTime) / 1000,
    legs: legs,
  };
}

// move ppl and camera

function restartJourney() {
  // reset clock and speed for replay
  elapsed = 0;
  speed = initialSpeed;
  accelerationTime = 0;
  barrierReached = false;
  cityMap.stop();
  hideNotice();
  totalDuration = standardRoute.duration;
  if (accessibleRoute)
    totalDuration = Math.max(totalDuration, accessibleRoute.duration);
  playing = true;
  setText("pause", "Pause");
  updateTimers();
  //show whole route first, clock still runs
  showOverview(0);
  cameraOverviewUntil = millis() + 900;
  cameraBarrierUntil = 0;
}

function showOverview(duration) {
  let bounds = new maplibregl.LngLatBounds();
  bounds.extend([start.lon, start.lat]);
  bounds.extend([destination.lon, destination.lat]);
  let routes = [standardRoute];
  if (barrierReached && accessibleRoute) routes.push(accessibleRoute);
  for (let route of routes) {
    for (let leg of route.legs) {
      for (let point of leg.points) bounds.extend(point);
    }
  }
  cityMap.fitBounds(bounds, {
    padding: mapPadding,
    duration: duration,
    maxZoom: 15,
  });
}

function checkBarrier() {
  if (!barrier || barrierReached || elapsed < barrier.time) return;
  barrierReached = true;
  setText("noticeTitle", barrier.title);
  setText("noticeStation", barrier.problemStation);
  document.getElementById("notice").hidden = false;
  // if barrier is at start, show overview first
  cameraBarrierUntil =
    Math.max(millis(), cameraOverviewUntil) + barrierDuration;
  cameraBarrierFocused = false;
}

function updateFollowCamera() {
  if (!playing || millis() < cameraOverviewUntil) return;
  if (millis() < cameraBarrierUntil) {
    if (!cameraBarrierFocused) {
      let bottom = document
        .getElementById("notice")
        .getBoundingClientRect().bottom;
      cityMap.flyTo({
        center: [barrier.lon, barrier.lat],
        zoom: 16.7,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        offset: [0, bottom * 0.74 - windowHeight / 2],
        duration: 1100,
      });
      cameraBarrierFocused = true;
    }
    return;
  }
  let white = currentPosition(standardRoute);
  let yellowRoute = barrierReached ? accessibleRoute : standardRoute;
  let yellow = yellowRoute ? currentPosition(yellowRoute) : null;
  if (yellow && barrierReached && !alternativeRoute)
    yellow = [barrier.lon, barrier.lat];

  let points = [];
  if (elapsed < standardRoute.duration) points.push(white);
  if (yellow && elapsed < yellowRoute.duration) points.push(yellow);
  if (!points.length) return;
  let bounds = new maplibregl.LngLatBounds(points[0], points[0]);
  for (let point of points) bounds.extend(point);
  // zoom out when ppl move apart
  let target = cityMap.cameraForBounds(bounds, {
    padding: mapPadding,
    maxZoom: 14.5,
  });
  if (!target) return;
  let center = cityMap.getCenter();
  let amount = 1 - Math.pow(0.92, Math.min(deltaTime, 100) / (1000 / 60));
  //smooth camera here, no extra map animation
  cityMap.jumpTo({
    center: [
      lerp(center.lng, target.center.lng, amount),
      lerp(center.lat, target.center.lat, amount),
    ],
    zoom: lerp(cityMap.getZoom(), target.zoom, amount),
  });
}

function legProgress(leg) {
  let startTime = (leg.startTime - journeyStartTime) / 1000;
  let duration = Math.max((leg.endTime - leg.startTime) / 1000, 1);
  return constrain((elapsed - startTime) / duration, 0, 1);
}

// use route distance so dots follow the turns
function positionOnLeg(leg, progress) {
  let target = leg.totalDistance * progress;
  for (let i = 1; i < leg.points.length; i++) {
    if (target > leg.distances[i]) continue;
    let distance = leg.distances[i] - leg.distances[i - 1];
    let amount = 0;
    if (distance > 0) amount = (target - leg.distances[i - 1]) / distance;
    let a = leg.points[i - 1];
    let b = leg.points[i];
    return [lerp(a[0], b[0], amount), lerp(a[1], b[1], amount)];
  }
  return leg.points[leg.points.length - 1];
}

function currentPosition(route) {
  let position = [start.lon, start.lat];
  for (let leg of route.legs) {
    if (elapsed < (leg.startTime - journeyStartTime) / 1000) break;
    position = positionOnLeg(leg, legProgress(leg));
  }
  return position;
}

function currentTransport(route) {
  if (elapsed >= route.duration) return "ARRIVED";
  for (let leg of route.legs) {
    if (elapsed < (leg.startTime - journeyStartTime) / 1000) return "WAITING";
    if (elapsed < (leg.endTime - journeyStartTime) / 1000) {
      if (leg.mode === "WALK") return "ON THE STREET";
      return leg.mode + " " + leg.routeShortName;
    }
  }
  return "";
}

// draw on map

function draw() {
  clear();
  if (mapReady && dataReady) {
    if (playing) {
      updatePlayback();
      updateTimers();
    }
    if (barrierReached && millis() >= cameraBarrierUntil) hideNotice();
    drawTravelers();
  }
}

function updatePlayback() {
  if (playing) {
    let seconds = Math.min(deltaTime, 100) / 1000;
    //dont speed up more during barrier hold
    if (millis() >= cameraBarrierUntil) {
      accelerationTime += seconds;
      // after 5 sec, double speed every 3 sec up to max
      if (accelerationTime > 5)
        speed = Math.min(
          initialSpeed * Math.pow(2, (accelerationTime - 5) / 3),
          maximumSpeed
        );
    }
    // one clock for both ppl
    elapsed = Math.min(elapsed + seconds * speed, totalDuration);
    checkBarrier();
    if (elapsed >= totalDuration) {
      playing = false;
      setText("pause", "Replay");
      showOverview(1200);
    }
  }
  updateFollowCamera();
}

function drawTravelers() {
  drawEndpoint(start, "A");
  drawEndpoint(destination, "B");
  drawJourney(standardRoute, standardColor, -3);
  if (accessibleRoute) {
    let yellowRoute = standardRoute;
    if (barrierReached) yellowRoute = accessibleRoute;
    drawJourney(yellowRoute, accessibleColor, 3);
  }
  drawBarrier();
}

function drawJourney(route, routeColor, offset) {
  let c = color(routeColor);
  for (let leg of route.legs) {
    noFill();
    stroke(red(c), green(c), blue(c), 65);
    strokeWeight(1);
    drawPath(leg, 1, offset);
    let progress = legProgress(leg);
    if (progress <= 0) continue;
    stroke(red(c), green(c), blue(c), 35);
    strokeWeight(14);
    drawPath(leg, progress, offset);
    stroke(routeColor);
    strokeWeight(4);
    if (leg.mode === "WALK") drawingContext.setLineDash([4, 5]);
    drawPath(leg, progress, offset);
    drawingContext.setLineDash([]);
  }
  let position = currentPosition(route);
  if (routeColor === accessibleColor && barrierReached && !alternativeRoute)
    position = [barrier.lon, barrier.lat];
  let p = cityMap.project(position);
  let x = p.x + offset;
  let y = p.y + offset;
  noStroke();
  fill(red(c), green(c), blue(c), 40);
  circle(x, y, 32);
  fill(red(c), green(c), blue(c), 100);
  circle(x, y, 22);
  fill(routeColor);
  circle(x, y, 12);
  fill(255);
  circle(x, y, 5);
}

function drawPath(leg, progress, offset) {
  let target = leg.totalDistance * progress;
  beginShape();
  for (let i = 0; i < leg.points.length; i++) {
    if (leg.distances[i] <= target) {
      let p = cityMap.project(leg.points[i]);
      vertex(p.x + offset, p.y + offset);
    }
  }
  let current = positionOnLeg(leg, progress);
  let p = cityMap.project(current);
  vertex(p.x + offset, p.y + offset);
  endShape();
}

function drawEndpoint(location, label) {
  let p = cityMap.project([location.lon, location.lat]);
  fill(8);
  stroke(255);
  strokeWeight(2);
  circle(p.x, p.y, 28);
  noStroke();
  fill(255);
  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  textSize(14);
  text(label, p.x, p.y);
  textSize(18);
  text(location.name, p.x, p.y - 28);
}

function drawBarrier() {
  if (!barrier || !barrierReached) return;
  let points = [
    [barrier.lon, barrier.lat],
    [barrier.affectedLon, barrier.affectedLat],
  ];
  noFill();
  stroke(accessibleColor);
  strokeWeight(2);
  for (let point of points) {
    let p = cityMap.project(point);
    circle(p.x, p.y, 22);
    line(p.x - 5, p.y - 5, p.x + 5, p.y + 5);
    line(p.x + 5, p.y - 5, p.x - 5, p.y + 5);
  }

  // Use the existing barrier camera window for the signal rings.
  let now = millis();
  if (now >= cameraOverviewUntil && now < cameraBarrierUntil) {
    let p = cityMap.project([barrier.lon, barrier.lat]);
    let c = color(accessibleColor);
    let time = now - (cameraBarrierUntil - 4000);
    for (let i = 0; i < 5; i++) {
      let size = (time * 0.12 + i * 48) % 240;
      let opacity = map(size, 0, 240, 220, 0);
      stroke(red(c), green(c), blue(c), opacity);
      strokeWeight(2);
      circle(p.x, p.y, size);
    }
  }
}

//update ui

let preQuizIndex = 0;
let preQuizQuestions = [
  {
    question:
      'When you hear "This is an accessible station," does it mean both directions have elevators?',
    answer: "no",
    explanation:
      "Many accessible stations only have elevators in one direction—you might be able to exit, but not return from the opposite platform.",
  },
  {
    question:
      "If a station has elevators, does it mean they are working right now?",
    answer: "no",
    explanation:
      "Train announcements reflect static station labels and do not update for real-time elevator outages.",
  },
  {
    question:
      "When elevators fail, is extra bus time mostly from slower traffic?",
    answer: "no",
    explanation:
      "Most delays come from detours and transfers—buses rarely mirror subway routes directly across bridges.",
  },
];

function initializePreQuiz() {
  document.getElementById("preQuizYes").onclick = function () {
    answerPreQuiz("yes");
  };
  document.getElementById("preQuizNo").onclick = function () {
    answerPreQuiz("no");
  };
  document.getElementById("preQuizSkip").onclick = closePreQuiz;
  document.getElementById("preQuizNext").onclick = function () {
    if (preQuizIndex === preQuizQuestions.length - 1) return closePreQuiz();
    preQuizIndex++;
    showPreQuizQuestion();
  };
  showPreQuizQuestion();
  syncPreQuiz();
}

function showPreQuizQuestion() {
  setText(
    "preQuizProgress",
    "Question " + (preQuizIndex + 1) + " of " + preQuizQuestions.length
  );
  setText("preQuizQuestion", preQuizQuestions[preQuizIndex].question);
  document.getElementById("preQuizChoices").hidden = false;
  document.getElementById("preQuizFeedback").hidden = true;
  document.getElementById("preQuizNext").hidden = true;
}

function answerPreQuiz(choice) {
  if (document.getElementById("preQuizChoices").hidden) return;
  let question = preQuizQuestions[preQuizIndex];
  let result = "Not quite — Answer: No";
  if (choice === question.answer) result = "Correct — Answer: No";
  setText("preQuizAnswer", result);
  setText("preQuizExplanation", question.explanation);
  setText(
    "preQuizNext",
    preQuizIndex === preQuizQuestions.length - 1 ? "Enter Map" : "Next"
  );
  document.getElementById("preQuizChoices").hidden = true;
  document.getElementById("preQuizFeedback").hidden = false;
  document.getElementById("preQuizNext").hidden = false;
}

function closePreQuiz() {
  document.getElementById("preQuizOverlay").hidden = true;
}

function syncPreQuiz() {
  let status = "Map ready";
  if (!mapReady) status = "Loading map…";
  else if (loading) status = "Loading journey data…";
  setText("preQuizStatus", status);
}

function updateControls() {
  syncPreQuiz();
  let locked = loading || !mapReady;
  for (let id of ["from", "to", "go"])
    document.getElementById(id).disabled = locked;
  for (let id of ["replay", "pause"])
    document.getElementById(id).disabled = loading || !dataReady;
}

function updateTimers() {
  // stop each timer when that person arrives
  setText("playbackSpeed", "×" + Math.round(speed));
  setText(
    "standardTime",
    formatTime(Math.min(elapsed, standardRoute.duration))
  );
  setText("standardTotal", currentTransport(standardRoute));
  let stepMode = currentTransport(accessibleRoute);
  let stepTime = formatTime(Math.min(elapsed, accessibleRoute.duration));
  let gap = "Unavailable";
  if (barrier && !alternativeRoute) {
    if (barrierReached) stepMode = "Journey interrupted";
  } else {
    //calc extra trip time, not animation time
    let difference = accessibleRoute.duration - standardRoute.duration;
    let sign = "+";
    if (difference < 0) sign = "−";
    gap = sign + Math.round(Math.abs(difference) / 60) + " min";
    if (Math.round(Math.abs(difference) / 60) === 0) gap = "0 min";
  }
  if (barrier && !barrierReached) stepMode = currentTransport(standardRoute);
  setText("accessibleTime", stepTime);
  setText("accessibleTotal", stepMode);
  setText("gap", gap);
  document.getElementById("progress").value = elapsed / totalDuration;
  let label = "Paused";
  if (playing) label = "Playing";
  if (elapsed >= totalDuration) label = "Complete";
  setText("progressLabel", label);
}

// small helpers

function routeHasMode(route, mode) {
  for (let leg of route.legs) {
    if (leg.mode === mode) return true;
  }
  return false;
}

function validPoint(point) {
  return (
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    point[0] >= -74.4 &&
    point[0] <= -73.5 &&
    point[1] >= 40.3 &&
    point[1] <= 41.1
  );
}

function geoDistance(a, b) {
  let correction = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  let x = (a[0] - b[0]) * correction;
  let y = a[1] - b[1];
  return Math.sqrt(x * x + y * y) * 111320;
}

function formatTime(seconds) {
  return nf(floor(seconds / 60), 2) + ":" + nf(floor(seconds % 60), 2);
}

function setText(id, text) {
  let element = document.getElementById(id);
  if (element.textContent !== text) element.textContent = text;
}

function showStatus(message) {
  setText("status", message);
  document.getElementById("status").hidden = false;
}

function hideStatus() {
  document.getElementById("status").hidden = true;
}

function hideNotice() {
  document.getElementById("notice").hidden = true;
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  if (cityMap) cityMap.resize();
}

// use api precision, map needs lon then lat
function decodePolyline(encoded, precision) {
  if (typeof encoded !== "string") return [];
  if (!Number.isInteger(precision) || precision < 0 || precision > 7) return [];
  try {
    let coordinates = polyline.decode(encoded, precision);
    let points = [];
    for (let i = 0; i < coordinates.length; i++) {
      let lat = coordinates[i][0];
      let lon = coordinates[i][1];
      points.push([lon, lat]);
    }
    return points;
  } catch (error) {
    return [];
  }
}

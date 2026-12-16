(() => {
  "use strict";

  const defaultLocation = { lat: 35.6298, lng: 139.7944 };
  const state = {
    location: { ...defaultLocation },
    height: 6,
    fov: 90,
    pitch: 45,
    heading: 180,
    mapZoom: 17,
    mapsReady: false,
    mapsLoading: false,
    aerialMap: null,
    previewMap: null,
    marker: null,
    coveragePolygon: null,
    geocoder: null,
    toastTimer: null
  };

  const $ = (id) => document.getElementById(id);
  const controls = {
    height: $("heightInput"),
    fov: $("fovInput"),
    pitch: $("pitchInput"),
    heading: $("headingInput"),
    location: $("locationInput")
  };

  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function getMetrics() {
    const horizontalHalfAngle = toRadians(state.fov / 2);
    const verticalHalfAngle = Math.atan(Math.tan(horizontalHalfAngle) * (9 / 16));
    const centerDistance = state.height / Math.tan(toRadians(state.pitch));
    const width = 2 * centerDistance * Math.tan(horizontalHalfAngle);
    const depth = 2 * centerDistance * Math.tan(verticalHalfAngle);
    const area = width * depth;
    return { width, depth, area, centerDistance, spaces: Math.max(1, Math.floor(width / 2.5)) };
  }

  function updateRangeFill(input) {
    const min = Number(input.min);
    const max = Number(input.max);
    const percentage = ((Number(input.value) - min) / (max - min)) * 100;
    input.style.background = `linear-gradient(to right, #c4f06e ${percentage}%, #354547 ${percentage}%)`;
  }

  function formatCoordinate(value, positive, negative) {
    return `${Math.abs(value).toFixed(4)}° ${value >= 0 ? positive : negative}`;
  }

  function updateCoordinateLabel() {
    $("coordinateLabel").textContent =
      `${formatCoordinate(state.location.lat, "N", "S")}, ${formatCoordinate(state.location.lng, "E", "W")}`;
    $("aerialMapCoordinate").textContent = `${toDms(state.location.lat, true)}  ${toDms(state.location.lng, false)}`;
  }

  function toDms(value, latitude) {
    const abs = Math.abs(value);
    const degrees = Math.floor(abs);
    const minutes = Math.floor((abs - degrees) * 60);
    const seconds = (((abs - degrees) * 60 - minutes) * 60).toFixed(1);
    const direction = latitude ? (value >= 0 ? "N" : "S") : (value >= 0 ? "E" : "W");
    return `${degrees}°${String(minutes).padStart(2, "0")}′${String(seconds).padStart(4, "0")}″${direction}`;
  }

  function updateCoverageOverlay() {
    const { width, depth, area, spaces } = getMetrics();
    $("heightOutput").innerHTML = `${state.height.toFixed(1)} <small>m</small>`;
    $("fovOutput").innerHTML = `${state.fov} <small>°</small>`;
    $("pitchOutput").innerHTML = `${state.pitch} <small>°</small>`;
    $("headingOutput").innerHTML = `${state.heading} <small>°</small>`;
    $("previewFov").textContent = `${state.fov}° FOV`;
    $("previewHeight").textContent = `${state.height.toFixed(1)} m`;
    $("previewPitch").textContent = `${state.pitch}°`;
    $("previewHeading").textContent = `方位 ${state.heading}°`;
    $("widthMetric").innerHTML = `${width.toFixed(1)} <small>m</small>`;
    $("depthMetric").innerHTML = `${depth.toFixed(1)} <small>m</small>`;
    $("areaMetric").innerHTML = `${Math.round(area)} <small>m²</small>`;
    $("spacesMetric").innerHTML = `約 ${spaces} <small>台分</small>`;
    $("coverageLabel").textContent = `約 ${width.toFixed(1)} m 幅`;
    $("compass").querySelector(".compass-needle").style.transform = `rotate(${state.heading}deg)`;
    $("mapCompass").style.transform = `rotate(${state.heading - 180}deg)`;

    const cone = $("aerialCameraOverlay").querySelector(".coverage-cone");
    const viewport = $("aerialViewport");
    const pixelWidth = Math.max(56, Math.min(250, width * 9));
    const pixelDepth = Math.max(55, Math.min(viewport.clientHeight * 0.62, depth * 8));
    cone.style.borderLeftWidth = `${pixelWidth / 2}px`;
    cone.style.borderRightWidth = `${pixelWidth / 2}px`;
    cone.style.borderBottomWidth = `${pixelDepth}px`;
    cone.style.left = `${-pixelWidth / 2}px`;
    cone.style.top = `${-pixelDepth}px`;
    cone.style.transform = `rotate(${state.heading}deg)`;
    $("aerialCameraOverlay").style.left = "49%";
    $("aerialCameraOverlay").style.top = "56%";
    $("previewFallback").querySelector(".preview-scene").style.transform =
      `rotateX(${Math.max(14, Math.min(42, state.pitch * 0.6))}deg) rotateZ(${(state.heading - 180) * 0.025}deg) scale(${1.12 + (state.height / 15) * 0.12})`;
    for (const input of Object.values(controls).slice(1)) updateRangeFill(input);
    syncGoogleMaps();
  }

  function toRadians(degrees) {
    return (degrees * Math.PI) / 180;
  }

  function destinationPoint(origin, distance, bearing) {
    const radius = 6371000;
    const angularDistance = distance / radius;
    const bearingRad = toRadians(bearing);
    const lat1 = toRadians(origin.lat);
    const lng1 = toRadians(origin.lng);
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angularDistance) +
      Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearingRad)
    );
    const lng2 = lng1 + Math.atan2(
      Math.sin(bearingRad) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2)
    );
    return { lat: (lat2 * 180) / Math.PI, lng: (lng2 * 180) / Math.PI };
  }

  function getCoveragePath() {
    const { depth, centerDistance } = getMetrics();
    const nearDistance = Math.max(0.1, centerDistance - depth / 2);
    const farDistance = centerDistance + depth / 2;
    const near = destinationPoint(state.location, nearDistance, state.heading);
    const far = destinationPoint(state.location, farDistance, state.heading);
    const nearWidth = 2 * nearDistance * Math.tan(toRadians(state.fov / 2));
    const farWidth = 2 * farDistance * Math.tan(toRadians(state.fov / 2));
    return [
      destinationPoint(near, nearWidth / 2, state.heading - 90),
      destinationPoint(far, farWidth / 2, state.heading - 90),
      destinationPoint(far, farWidth / 2, state.heading + 90),
      destinationPoint(near, nearWidth / 2, state.heading + 90)
    ];
  }

  function syncGoogleMaps() {
    if (!state.mapsReady) return;
    const { width } = getMetrics();
    const previewWidth = $("previewViewport").clientWidth || 640;
    const metersPerPixel = width / Math.max(240, previewWidth * 0.85);
    const mapZoom = Math.max(12, Math.min(21, Math.log2(
      (40075016.686 * Math.cos(toRadians(state.location.lat))) / (256 * metersPerPixel)
    )));
    const previewCenter = destinationPoint(state.location, getMetrics().centerDistance, state.heading);

    state.aerialMap.setCenter(state.location);
    state.aerialMap.setZoom(state.mapZoom);
    state.previewMap.setCenter(previewCenter);
    state.previewMap.setZoom(mapZoom);
    state.previewMap.setHeading(state.heading);
    state.previewMap.setTilt(Math.min(67.5, Math.max(0, state.pitch)));
    state.marker.setPosition(state.location);
    state.coveragePolygon.setPath(getCoveragePath());
  }

  function setLocation(location) {
    state.location = { lat: location.lat, lng: location.lng };
    updateCoordinateLabel();
    if (state.mapsReady) syncGoogleMaps();
  }

  function handleMapClick(event) {
    if (event.latLng) setLocation({ lat: event.latLng.lat(), lng: event.latLng.lng() });
  }

  function initializeMaps() {
    if (!window.google?.maps || state.mapsReady) return;
    const commonOptions = {
      center: state.location,
      zoom: state.mapZoom,
      mapTypeId: "satellite",
      disableDefaultUI: true,
      clickableIcons: false,
      gestureHandling: "greedy",
      keyboardShortcuts: false,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false
    };
    state.aerialMap = new google.maps.Map($("aerialMap"), {
      ...commonOptions,
      zoomControl: false,
      tilt: 0,
      heading: 0
    });
    state.previewMap = new google.maps.Map($("previewMap"), {
      ...commonOptions,
      zoomControl: false,
      heading: state.heading,
      tilt: state.pitch
    });
    state.marker = new google.maps.Marker({
      map: state.aerialMap,
      position: state.location,
      draggable: true,
      title: "カメラ位置",
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 7,
        fillColor: "#c4f06e",
        fillOpacity: 1,
        strokeColor: "#1d2b24",
        strokeWeight: 3
      }
    });
    state.coveragePolygon = new google.maps.Polygon({
      map: state.aerialMap,
      paths: getCoveragePath(),
      strokeColor: "#d8ff8c",
      strokeOpacity: 0.95,
      strokeWeight: 2,
      fillColor: "#c4f06e",
      fillOpacity: 0.22,
      clickable: false
    });
    state.geocoder = new google.maps.Geocoder();
    state.aerialMap.addListener("click", handleMapClick);
    state.marker.addListener("dragend", (event) => {
      if (event.latLng) setLocation({ lat: event.latLng.lat(), lng: event.latLng.lng() });
    });
    state.mapsReady = true;
    $("aerialFallback").hidden = true;
    $("previewFallback").hidden = true;
    $("demoHint").hidden = true;
    $("apiIndicator").classList.add("connected");
    $("apiStatus").textContent = "Google Maps 接続済み";
    $("placementTitle").textContent = "地図上をクリックして配置";
    $("placementHint").textContent = "マーカーをドラッグして調整できます";
    $("imagerySource").textContent = "GOOGLE SATELLITE";
    $("imagerySource").parentElement.classList.add("connected");
    $("topStatus").textContent = "Google 航空写真でシミュレーション中";
    updateCoverageOverlay();
    window.google.maps.event.addListenerOnce(state.aerialMap, "idle", () => {
      state.mapZoom = state.aerialMap.getZoom() || state.mapZoom;
    });
  }

  function connectGoogleMaps(key) {
    const apiKey = key.trim();
    if (!apiKey) {
      showToast("Google Maps API キーを入力してください。");
      return;
    }
    if (state.mapsReady) {
      showToast("Google Maps はすでに接続されています。");
      return;
    }
    if (state.mapsLoading) return;
    state.mapsLoading = true;
    $("apiConnect").disabled = true;
    $("apiConnect").textContent = "接続中…";
    window.gm_authFailure = () => {
      state.mapsLoading = false;
      $("apiConnect").disabled = false;
      $("apiConnect").textContent = "接続";
      showToast("Google Maps の認証に失敗しました。API キーと利用設定を確認してください。");
    };
    const callbackName = "__parkScopeMapsReady";
    window[callbackName] = () => {
      state.mapsLoading = false;
      $("apiConnect").disabled = false;
      $("apiConnect").textContent = "接続";
      try {
        initializeMaps();
        localStorage.setItem("parkscope-google-maps-key", apiKey);
        $("apiForm").hidden = true;
        $("apiToggle").innerHTML = "Google Maps API キーを設定 <span>＋</span>";
      } catch (error) {
        console.error("Google Maps initialization failed", error);
        showToast("地図の初期化に失敗しました。API の有効化設定を確認してください。");
      }
      delete window[callbackName];
    };
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&callback=${callbackName}&loading=async`;
    script.async = true;
    script.onerror = () => {
      state.mapsLoading = false;
      $("apiConnect").disabled = false;
      $("apiConnect").textContent = "接続";
      delete window[callbackName];
      showToast("Google Maps を読み込めませんでした。ネットワークと API キーを確認してください。");
    };
    document.head.appendChild(script);
  }

  function searchLocation() {
    const query = controls.location.value.trim();
    if (!query) {
      showToast("住所や施設名を入力してください。");
      return;
    }
    if (!state.mapsReady || !state.geocoder) {
      showToast("場所検索には Google Maps API キーの設定が必要です。");
      return;
    }
    state.geocoder.geocode({ address: query, language: "ja" }, (results, status) => {
      if (status === "OK" && results?.[0]) {
        const point = results[0].geometry.location;
        setLocation({ lat: point.lat(), lng: point.lng() });
        state.aerialMap.setZoom(17);
        state.mapZoom = 17;
        $("topStatus").textContent = results[0].formatted_address;
      } else {
        showToast(`場所が見つかりませんでした (${status})。`);
      }
    });
  }

  function attachEvents() {
    for (const input of Object.values(controls).slice(0, 4)) {
      input.addEventListener("input", () => {
        const value = Number(input.value);
        if (input === controls.height) state.height = value;
        else if (input === controls.fov) state.fov = value;
        else if (input === controls.pitch) state.pitch = value;
        else state.heading = value;
        updateCoverageOverlay();
      });
    }
    $("searchButton").addEventListener("click", searchLocation);
    controls.location.addEventListener("keydown", (event) => {
      if (event.key === "Enter") searchLocation();
    });
    $("apiToggle").addEventListener("click", () => {
      $("apiForm").hidden = !$("apiForm").hidden;
      if (!$("apiForm").hidden) $("apiKeyInput").focus();
    });
    $("apiConnect").addEventListener("click", () => connectGoogleMaps($("apiKeyInput").value));
    $("apiKeyInput").addEventListener("keydown", (event) => {
      if (event.key === "Enter") connectGoogleMaps($("apiKeyInput").value);
    });
    $("copyCoords").addEventListener("click", async () => {
      const coords = `${state.location.lat.toFixed(6)}, ${state.location.lng.toFixed(6)}`;
      try {
        await navigator.clipboard.writeText(coords);
        showToast("座標をコピーしました。");
      } catch {
        showToast(coords);
      }
    });
    $("locateButton").addEventListener("click", () => {
      if (state.mapsReady) state.aerialMap.panTo(state.location);
      else showToast("カメラ位置は地図の中央に表示されています。");
    });
    document.querySelectorAll(".map-zoom-controls button").forEach((button) => {
      button.addEventListener("click", () => {
        state.mapZoom = Math.max(12, Math.min(21, state.mapZoom + (button.dataset.zoom === "in" ? 1 : -1)));
        if (state.mapsReady) state.aerialMap.setZoom(state.mapZoom);
      });
    });
    $("satelliteTab").addEventListener("click", () => setActiveTab("satellite"));
    $("cameraTab").addEventListener("click", () => setActiveTab("camera"));
    $("resetButton").addEventListener("click", () => {
      state.height = 6;
      state.fov = 90;
      state.pitch = 45;
      state.heading = 180;
      state.mapZoom = 17;
      controls.height.value = state.height;
      controls.fov.value = state.fov;
      controls.pitch.value = state.pitch;
      controls.heading.value = state.heading;
      controls.location.value = "東京国際展示場";
      setLocation(defaultLocation);
      $("topStatus").textContent = state.mapsReady ? "Google 航空写真でシミュレーション中" : "シミュレーション準備完了";
      updateCoverageOverlay();
      showToast("初期設定に戻しました。");
    });
    window.addEventListener("resize", () => {
      if (state.mapsReady) syncGoogleMaps();
      updateCoverageOverlay();
    });
  }

  function setActiveTab(tab) {
    const cameraFocus = tab === "camera";
    document.body.classList.toggle("camera-focus", cameraFocus);
    $("satelliteTab").classList.toggle("active", !cameraFocus);
    $("cameraTab").classList.toggle("active", cameraFocus);
    $("satelliteTab").setAttribute("aria-selected", String(!cameraFocus));
    $("cameraTab").setAttribute("aria-selected", String(cameraFocus));
    if (state.mapsReady) {
      window.google.maps.event.trigger(cameraFocus ? state.previewMap : state.aerialMap, "resize");
      syncGoogleMaps();
    }
  }

  function start() {
    attachEvents();
    updateCoordinateLabel();
    updateCoverageOverlay();
    const savedKey = localStorage.getItem("parkscope-google-maps-key");
    if (savedKey) {
      $("apiKeyInput").value = savedKey;
      connectGoogleMaps(savedKey);
    }
  }

  start();
})();

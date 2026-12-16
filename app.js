(() => {
  "use strict";

  const defaultLocation = { lat: 35.6298, lng: 139.7944 };
  const cameraColors = ["#c4f06e", "#61d8e6", "#ffb56d", "#ef82b8", "#a996ff", "#f2e66b"];
  const state = {
    mapCenter: { ...defaultLocation },
    mapZoom: 17,
    mapSource: "satellite",
    imageScale: 1,
    imageRotation: 0,
    mapImageName: "",
    mapImageObjectUrl: null,
    imageLoadToken: 0,
    cameras: [{
      id: "camera-1",
      name: "CAM 01",
      lat: defaultLocation.lat,
      lng: defaultLocation.lng,
      height: 6,
      fov: 90,
      pitch: 45,
      heading: 180,
      demoX: 49,
      demoY: 56
    }],
    selectedCameraId: "camera-1",
    nextCameraNumber: 2,
    mapsReady: false,
    mapsLoading: false,
    aerialMap: null,
    previewMap: null,
    geocoder: null,
    dragging: null,
    toastTimer: null
  };

  const $ = (id) => document.getElementById(id);
  const controls = {
    height: $("heightInput"),
    fov: $("fovInput"),
    pitch: $("pitchInput"),
    heading: $("headingInput"),
    location: $("locationInput"),
    imageScale: $("imageScaleInput"),
    imageRotation: $("imageRotationInput")
  };
  const rangeControls = [controls.height, controls.fov, controls.pitch, controls.heading];
  const imageRangeControls = [controls.imageScale, controls.imageRotation];

  function getSelectedCamera() {
    const camera = state.cameras.find((item) => item.id === state.selectedCameraId);
    if (!camera) throw new Error(`Selected camera not found: ${state.selectedCameraId}`);
    return camera;
  }

  function cameraColor(camera) {
    return cameraColors[state.cameras.indexOf(camera) % cameraColors.length];
  }

  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function toRadians(degrees) {
    return (degrees * Math.PI) / 180;
  }

  function getMetrics(camera = getSelectedCamera()) {
    const horizontalHalfAngle = toRadians(camera.fov / 2);
    const verticalHalfAngle = Math.atan(Math.tan(horizontalHalfAngle) * (9 / 16));
    const centerDistance = camera.height / Math.tan(toRadians(camera.pitch));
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

  function updateImageMapGeometry(imageWidth, imageHeight) {
    const image = $("uploadedMapImage");
    const width = imageWidth || image.naturalWidth;
    const height = imageHeight || image.naturalHeight;
    if (!width || !height) return;
    const viewport = $("aerialViewport");
    const fitScale = Math.min(
      viewport.clientWidth / width,
      viewport.clientHeight / height
    );
    $("mapScene").style.setProperty("--image-width", `${width * fitScale}px`);
    $("mapScene").style.setProperty("--image-height", `${height * fitScale}px`);
  }

  function updateImageMapSettings() {
    $("imageScaleOutput").innerHTML = `${state.imageScale.toFixed(2)} <small>×</small>`;
    $("imageRotationOutput").innerHTML = `${state.imageRotation} <small>°</small>`;
    updateRangeFill(controls.imageScale);
    updateRangeFill(controls.imageRotation);
    $("mapScene").style.setProperty("--map-scale", state.imageScale);
    $("mapScene").style.setProperty("--map-rotation", `${state.imageRotation}deg`);
  }

  function setMapSource(source) {
    if (source === "image" && !state.mapImageName) {
      showToast("先に画像ファイルを読み込んでください。");
      return;
    }
    state.mapSource = source;
    const imageActive = source === "image";
    const googleActive = state.mapsReady && !imageActive;
    $("mapScene").hidden = googleActive;
    $("aerialMap").hidden = !googleActive;
    $("cameraOverlays").hidden = googleActive;
    $("aerialFallback").hidden = imageActive || googleActive;
    $("demoHint").hidden = imageActive || state.mapsReady;
    $("uploadedMapLayer").hidden = !imageActive;
    $("previewImageMap").hidden = !imageActive;
    $("previewMap").hidden = imageActive || !state.mapsReady;
    $("previewFallback").hidden = imageActive || state.mapsReady;
    $("imageMapSettings").hidden = !imageActive;
    $("mapScene").classList.toggle("image-mode", imageActive);
    $("satelliteSourceButton").classList.toggle("active", !imageActive);
    $("imageSourceButton").classList.toggle("active", imageActive);
    $("satelliteSourceButton").setAttribute("aria-pressed", String(!imageActive));
    $("imageSourceButton").setAttribute("aria-pressed", String(imageActive));
    $("aerialMapTitle").textContent = imageActive ? "画像マップ" : "航空写真";
    $("imagerySource").textContent = imageActive
      ? "CUSTOM IMAGE"
      : state.mapsReady ? "GOOGLE SATELLITE" : "DEMO IMAGERY";
    $("imagerySource").parentElement.classList.toggle("connected", googleActive);
    updateCoordinateLabel();
    if (imageActive) {
      updateImageMapGeometry();
      updateImageMapSettings();
    } else {
      $("mapScene").style.transform = "";
    }
  }

  function loadMapImage(source, fileName, objectUrl = null) {
    const requestId = ++state.imageLoadToken;
    const candidate = new Image();
    candidate.onload = () => {
      if (requestId !== state.imageLoadToken) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return;
      }
      const previousObjectUrl = state.mapImageObjectUrl;
      state.mapImageObjectUrl = objectUrl;
      state.mapImageName = fileName;
      $("imageMapName").textContent = `${fileName} · ${candidate.naturalWidth} × ${candidate.naturalHeight}`;
      $("uploadedMapImage").src = source;
      $("previewMapImage").src = source;
      updateImageMapGeometry(candidate.naturalWidth, candidate.naturalHeight);
      setMapSource("image");
      if (previousObjectUrl && previousObjectUrl !== objectUrl) URL.revokeObjectURL(previousObjectUrl);
    };
    candidate.onerror = () => {
      if (requestId !== state.imageLoadToken) return;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      showToast(`画像を読み込めませんでした: ${fileName}`);
    };
    candidate.src = source;
  }

  function loadMapImageFile(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("画像ファイルを選択してください。");
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    loadMapImage(objectUrl, file.name, objectUrl);
  }

  function formatCoordinate(value, positive, negative) {
    return `${Math.abs(value).toFixed(4)}° ${value >= 0 ? positive : negative}`;
  }

  function toDms(value, latitude) {
    const abs = Math.abs(value);
    const degrees = Math.floor(abs);
    const minutes = Math.floor((abs - degrees) * 60);
    const seconds = (((abs - degrees) * 60 - minutes) * 60).toFixed(1);
    const direction = latitude ? (value >= 0 ? "N" : "S") : (value >= 0 ? "E" : "W");
    return `${degrees}°${String(minutes).padStart(2, "0")}′${String(seconds).padStart(4, "0")}″${direction}`;
  }

  function updateCoordinateLabel() {
    const camera = getSelectedCamera();
    $("placementTitle").textContent = `${camera.name} の位置`;
    if (state.mapSource === "image") {
      $("coordinateLabel").textContent = "画像上の相対位置（GPS未設定）";
      $("aerialMapCoordinate").textContent = "IMAGE MAP · NO GEOREFERENCE";
      $("copyCoords").disabled = true;
      return;
    }
    $("coordinateLabel").textContent =
      `${formatCoordinate(camera.lat, "N", "S")}, ${formatCoordinate(camera.lng, "E", "W")}`;
    $("aerialMapCoordinate").textContent = `${toDms(camera.lat, true)}  ${toDms(camera.lng, false)}`;
    $("copyCoords").disabled = false;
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

  function getCoveragePath(camera) {
    const { depth, centerDistance } = getMetrics(camera);
    const nearDistance = Math.max(0.1, centerDistance - depth / 2);
    const farDistance = centerDistance + depth / 2;
    const near = destinationPoint(camera, nearDistance, camera.heading);
    const far = destinationPoint(camera, farDistance, camera.heading);
    const nearWidth = 2 * nearDistance * Math.tan(toRadians(camera.fov / 2));
    const farWidth = 2 * farDistance * Math.tan(toRadians(camera.fov / 2));
    return [
      destinationPoint(near, nearWidth / 2, camera.heading - 90),
      destinationPoint(far, farWidth / 2, camera.heading - 90),
      destinationPoint(far, farWidth / 2, camera.heading + 90),
      destinationPoint(near, nearWidth / 2, camera.heading + 90)
    ];
  }

  function renderCameraList() {
    const list = $("cameraList");
    list.innerHTML = state.cameras.map((camera) => {
      const active = camera.id === state.selectedCameraId;
      const color = cameraColor(camera);
      return `<button class="camera-choice${active ? " active" : ""}" type="button" data-camera-id="${camera.id}" aria-pressed="${active}" style="--camera-color:${color}">
        <span class="camera-choice-name"><i></i>${camera.name}</span>
        <small>${camera.height.toFixed(1)} m · ${camera.fov}°</small>
      </button>`;
    }).join("");
    $("cameraCount").textContent = `${state.cameras.length}台`;
    $("deleteCameraButton").disabled = state.cameras.length <= 1;
    $("panelCameraIndex").textContent =
      `${String(state.cameras.indexOf(getSelectedCamera()) + 1).padStart(2, "0")} / ${String(state.cameras.length).padStart(2, "0")}`;
  }

  function renderCameraOverlays() {
    $("cameraOverlays").innerHTML = state.cameras.map((camera) => {
      const selected = camera.id === state.selectedCameraId;
      return `<div class="camera-overlay${selected ? " selected" : ""}" data-camera-id="${camera.id}" style="--camera-color:${cameraColor(camera)}">
        <div class="coverage-cone"></div>
        <button class="camera-marker${selected ? " selected" : ""}" type="button" data-camera-id="${camera.id}" aria-label="${camera.name}を移動" aria-pressed="${selected}">
          <span>${camera.name}</span><i></i>
        </button>
      </div>`;
    }).join("");
    updateCameraOverlayStyles();
  }

  function updateCameraOverlayStyles() {
    const viewport = $("aerialViewport");
    for (const camera of state.cameras) {
      const overlay = $("cameraOverlays").querySelector(`[data-camera-id="${camera.id}"].camera-overlay`);
      if (!overlay) continue;
      const selected = camera.id === state.selectedCameraId;
      const { width, depth } = getMetrics(camera);
      const pixelWidth = Math.max(42, Math.min(250, width * 9));
      const pixelDepth = Math.max(48, Math.min(viewport.clientHeight * 0.62, depth * 8));
      const cone = overlay.querySelector(".coverage-cone");
      overlay.style.left = `${camera.demoX}%`;
      overlay.style.top = `${camera.demoY}%`;
      overlay.classList.toggle("selected", selected);
      cone.style.borderLeftWidth = `${pixelWidth / 2}px`;
      cone.style.borderRightWidth = `${pixelWidth / 2}px`;
      cone.style.borderBottomWidth = `${pixelDepth}px`;
      cone.style.left = `${-pixelWidth / 2}px`;
      cone.style.top = `${-pixelDepth}px`;
      cone.style.transform = `rotate(${camera.heading}deg)`;
      overlay.querySelector(".camera-marker").classList.toggle("selected", selected);
    }
  }

  function updateSelectedCameraView() {
    const camera = getSelectedCamera();
    const { width, depth, area, spaces } = getMetrics(camera);

    controls.height.value = camera.height;
    controls.fov.value = camera.fov;
    controls.pitch.value = camera.pitch;
    controls.heading.value = camera.heading;
    $("heightOutput").innerHTML = `${camera.height.toFixed(1)} <small>m</small>`;
    $("fovOutput").innerHTML = `${camera.fov} <small>°</small>`;
    $("pitchOutput").innerHTML = `${camera.pitch} <small>°</small>`;
    $("headingOutput").innerHTML = `${camera.heading} <small>°</small>`;
    $("previewFov").textContent = `${camera.fov}° FOV`;
    $("previewHeight").textContent = `${camera.height.toFixed(1)} m`;
    $("previewPitch").textContent = `${camera.pitch}°`;
    $("previewHeading").textContent = `方位 ${camera.heading}°`;
    $("previewCameraName").textContent = camera.name;
    $("widthMetric").innerHTML = `${width.toFixed(1)} <small>m</small>`;
    $("depthMetric").innerHTML = `${depth.toFixed(1)} <small>m</small>`;
    $("areaMetric").innerHTML = `${Math.round(area)} <small>m²</small>`;
    $("spacesMetric").innerHTML = `約 ${spaces} <small>台分</small>`;
    $("coverageLabel").textContent = `約 ${width.toFixed(1)} m 幅`;
    $("compass").querySelector(".compass-needle").style.transform = `rotate(${camera.heading}deg)`;
    $("mapCompass").style.transform = `rotate(${camera.heading - 180}deg)`;
    $("previewFallback").querySelector(".preview-scene").style.transform =
      `rotateX(${Math.max(14, Math.min(42, camera.pitch * 0.6))}deg) rotateZ(${(camera.heading - 180) * 0.025}deg) scale(${1.12 + (camera.height / 15) * 0.12})`;
    $("previewImageMap").style.setProperty("--preview-image-pitch", `${Math.max(14, Math.min(42, camera.pitch * 0.6))}deg`);
    $("previewImageMap").style.setProperty("--preview-image-heading", `${(camera.heading - 180) * 0.025}deg`);
    for (const input of rangeControls) updateRangeFill(input);
    updateCoordinateLabel();
    updateCameraOverlayStyles();
    renderCameraList();
    syncGoogleMaps();
  }

  function createGoogleCameraObjects(camera) {
    const color = cameraColor(camera);
    camera.marker = new google.maps.Marker({
      map: state.aerialMap,
      position: camera,
      draggable: true,
      title: camera.name,
      label: { text: camera.name, color: "#14201e", fontSize: "9px", fontWeight: "700" },
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: camera.id === state.selectedCameraId ? 8 : 6,
        fillColor: color,
        fillOpacity: 1,
        strokeColor: "#1d2b24",
        strokeWeight: 2
      }
    });
    camera.coverage = new google.maps.Polygon({
      map: state.aerialMap,
      paths: getCoveragePath(camera),
      strokeColor: color,
      strokeOpacity: camera.id === state.selectedCameraId ? 0.95 : 0.55,
      strokeWeight: camera.id === state.selectedCameraId ? 2 : 1,
      fillColor: color,
      fillOpacity: camera.id === state.selectedCameraId ? 0.2 : 0.09,
      clickable: false
    });
    camera.marker.addListener("click", () => selectCamera(camera.id));
    camera.marker.addListener("dragend", (event) => {
      if (event.latLng) {
        camera.lat = event.latLng.lat();
        camera.lng = event.latLng.lng();
        selectCamera(camera.id);
      }
    });
  }

  function syncGoogleMaps(center = false) {
    if (!state.mapsReady) return;
    if (center) state.aerialMap.panTo(state.mapCenter);
    state.aerialMap.setZoom(state.mapZoom);
    const camera = getSelectedCamera();
    const { width, centerDistance } = getMetrics(camera);
    const previewWidth = $("previewViewport").clientWidth || 640;
    const metersPerPixel = width / Math.max(240, previewWidth * 0.85);
    const previewZoom = Math.max(12, Math.min(21, Math.log2(
      (40075016.686 * Math.cos(toRadians(camera.lat))) / (256 * metersPerPixel)
    )));
    state.previewMap.setCenter(destinationPoint(camera, centerDistance, camera.heading));
    state.previewMap.setZoom(previewZoom);
    state.previewMap.setHeading(camera.heading);
    state.previewMap.setTilt(Math.min(67.5, Math.max(0, camera.pitch)));

    for (const item of state.cameras) {
      if (!item.marker || !item.coverage) createGoogleCameraObjects(item);
      const color = cameraColor(item);
      const selected = item.id === state.selectedCameraId;
      item.marker.setPosition({ lat: item.lat, lng: item.lng });
      item.marker.setTitle(item.name);
      item.marker.setLabel({ text: item.name, color: "#14201e", fontSize: "9px", fontWeight: "700" });
      item.marker.setIcon({
        path: google.maps.SymbolPath.CIRCLE,
        scale: selected ? 8 : 6,
        fillColor: color,
        fillOpacity: 1,
        strokeColor: "#1d2b24",
        strokeWeight: 2
      });
      item.coverage.setPath(getCoveragePath(item));
      item.coverage.setOptions({
        strokeColor: color,
        strokeOpacity: selected ? 0.95 : 0.55,
        strokeWeight: selected ? 2 : 1,
        fillColor: color,
        fillOpacity: selected ? 0.2 : 0.09
      });
    }
  }

  function setCameraLocation(cameraId, location) {
    const camera = state.cameras.find((item) => item.id === cameraId);
    if (!camera) return;
    camera.lat = location.lat;
    camera.lng = location.lng;
    if (camera.id === state.selectedCameraId) {
      updateCoordinateLabel();
      updateCameraOverlayStyles();
    }
    syncGoogleMaps();
  }

  function handleMapClick(event) {
    if (event.latLng) {
      setCameraLocation(getSelectedCamera().id, { lat: event.latLng.lat(), lng: event.latLng.lng() });
    }
  }

  function initializeMaps() {
    if (!window.google?.maps || state.mapsReady) return;
    const commonOptions = {
      center: state.mapCenter,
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
      heading: 180,
      tilt: 45
    });
    state.geocoder = new google.maps.Geocoder();
    state.aerialMap.addListener("click", handleMapClick);
    state.mapsReady = true;
    $("demoHint").hidden = true;
    $("apiIndicator").classList.add("connected");
    $("apiStatus").textContent = "Google Maps 接続済み";
    $("placementHint").textContent = "カメラマーカーをドラッグして移動できます";
    $("topStatus").textContent = "Google 航空写真でシミュレーション中";
    updateSelectedCameraView();
    setMapSource(state.mapSource);
    syncGoogleMaps(true);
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
    if (state.mapSource === "image") {
      showToast("画像マップでは住所検索できません。画像上でカメラをドラッグしてください。");
      return;
    }
    if (!state.mapsReady || !state.geocoder) {
      showToast("場所検索には Google Maps API キーの設定が必要です。");
      return;
    }
    state.geocoder.geocode({ address: query, language: "ja" }, (results, status) => {
      if (status === "OK" && results?.[0]) {
        const point = results[0].geometry.location;
        const location = { lat: point.lat(), lng: point.lng() };
        state.mapCenter = location;
        state.mapZoom = 17;
        setCameraLocation(getSelectedCamera().id, location);
        state.aerialMap.setZoom(state.mapZoom);
        syncGoogleMaps(true);
        $("topStatus").textContent = results[0].formatted_address;
      } else {
        showToast(`場所が見つかりませんでした (${status})。`);
      }
    });
  }

  function selectCamera(cameraId) {
    if (!state.cameras.some((camera) => camera.id === cameraId)) return;
    state.selectedCameraId = cameraId;
    renderCameraOverlays();
    updateSelectedCameraView();
  }

  function addCamera() {
    const source = getSelectedCamera();
    const number = state.nextCameraNumber++;
    const position = destinationPoint(source, 8, source.heading + 90);
    const camera = {
      id: `camera-${number}`,
      name: `CAM ${String(number).padStart(2, "0")}`,
      lat: position.lat,
      lng: position.lng,
      height: source.height,
      fov: source.fov,
      pitch: source.pitch,
      heading: source.heading,
      demoX: Math.max(8, Math.min(92, source.demoX + 10)),
      demoY: Math.max(8, Math.min(92, source.demoY + 8))
    };
    state.cameras.push(camera);
    state.selectedCameraId = camera.id;
    renderCameraOverlays();
    updateSelectedCameraView();
  }

  function deleteSelectedCamera() {
    if (state.cameras.length <= 1) return;
    const camera = getSelectedCamera();
    if (camera.marker) camera.marker.setMap(null);
    if (camera.coverage) camera.coverage.setMap(null);
    state.cameras = state.cameras.filter((item) => item.id !== camera.id);
    state.selectedCameraId = state.cameras[0].id;
    renderCameraOverlays();
    updateSelectedCameraView();
  }

  function handleDemoPointerDown(event) {
    const marker = event.target.closest(".camera-marker");
    if (!marker || state.mapsReady || event.button !== 0) return;
    event.preventDefault();
    const cameraId = marker.dataset.cameraId;
    const camera = state.cameras.find((item) => item.id === cameraId);
    if (!camera) return;
    state.dragging = {
      cameraId,
      startX: event.clientX,
      startY: event.clientY,
      startLat: camera.lat,
      startLng: camera.lng,
      startDemoX: camera.demoX,
      startDemoY: camera.demoY
    };
    selectCamera(cameraId);
  }

  function handleDemoPointerMove(event) {
    if (!state.dragging || (event.buttons !== undefined && event.buttons === 0)) return;
    const drag = state.dragging;
    const camera = state.cameras.find((item) => item.id === drag.cameraId);
    if (!camera) return;
    const rect = $("aerialViewport").getBoundingClientRect();
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    let localDeltaX = deltaX;
    let localDeltaY = deltaY;
    if (state.mapSource === "image") {
      const rotation = toRadians(state.imageRotation);
      localDeltaX = (deltaX * Math.cos(rotation) + deltaY * Math.sin(rotation)) / state.imageScale;
      localDeltaY = (-deltaX * Math.sin(rotation) + deltaY * Math.cos(rotation)) / state.imageScale;
    }
    const overlayWidth = $("cameraOverlays").clientWidth || rect.width;
    const overlayHeight = $("cameraOverlays").clientHeight || rect.height;
    camera.demoX = Math.max(3, Math.min(97, drag.startDemoX + (localDeltaX / overlayWidth) * 100));
    camera.demoY = Math.max(4, Math.min(96, drag.startDemoY + (localDeltaY / overlayHeight) * 100));
    if (state.mapSource !== "image") {
      const metersPerPixel = (40075016.686 * Math.cos(toRadians(drag.startLat))) / (256 * (2 ** state.mapZoom));
      camera.lng = drag.startLng + (localDeltaX * metersPerPixel) /
        (111319.49 * Math.cos(toRadians(drag.startLat)));
      camera.lat = drag.startLat - (localDeltaY * metersPerPixel) / 111319.49;
      updateCoordinateLabel();
    }
    updateCameraOverlayStyles();
    renderCameraList();
    syncGoogleMaps();
  }

  function finishDemoDrag() {
    if (!state.dragging) return;
    state.dragging = null;
    renderCameraList();
  }

  function attachEvents() {
    for (const input of rangeControls) {
      input.addEventListener("input", () => {
        const camera = getSelectedCamera();
        if (input === controls.height) camera.height = Number(input.value);
        else if (input === controls.fov) camera.fov = Number(input.value);
        else if (input === controls.pitch) camera.pitch = Number(input.value);
        else camera.heading = Number(input.value);
        updateSelectedCameraView();
      });
    }
    controls.imageScale.addEventListener("input", () => {
      state.imageScale = Number(controls.imageScale.value);
      updateImageMapSettings();
    });
    controls.imageRotation.addEventListener("input", () => {
      state.imageRotation = Number(controls.imageRotation.value);
      updateImageMapSettings();
    });
    $("satelliteSourceButton").addEventListener("click", () => setMapSource("satellite"));
    $("imageSourceButton").addEventListener("click", () => setMapSource("image"));
    $("uploadMapImageButton").addEventListener("click", () => $("mapImageInput").click());
    $("mapImageInput").addEventListener("change", (event) => {
      const [file] = event.target.files;
      loadMapImageFile(file);
      event.target.value = "";
    });
    $("loadSampleImageButton").addEventListener("click", () => {
      loadMapImage("./test/kobe_airport.png", "kobe_airport.png");
    });
    $("resetImageView").addEventListener("click", () => {
      state.imageScale = 1;
      state.imageRotation = 0;
      controls.imageScale.value = state.imageScale;
      controls.imageRotation.value = state.imageRotation;
      updateImageMapSettings();
    });
    $("searchButton").addEventListener("click", searchLocation);
    controls.location.addEventListener("keydown", (event) => {
      if (event.key === "Enter") searchLocation();
    });
    $("cameraList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-camera-id]");
      if (button) selectCamera(button.dataset.cameraId);
    });
    $("addCameraButton").addEventListener("click", addCamera);
    $("deleteCameraButton").addEventListener("click", deleteSelectedCamera);
    $("cameraOverlays").addEventListener("pointerdown", handleDemoPointerDown);
    window.addEventListener("pointermove", handleDemoPointerMove);
    window.addEventListener("pointerup", finishDemoDrag);
    window.addEventListener("pointercancel", finishDemoDrag);
    $("apiToggle").addEventListener("click", () => {
      $("apiForm").hidden = !$("apiForm").hidden;
      if (!$("apiForm").hidden) $("apiKeyInput").focus();
    });
    $("apiConnect").addEventListener("click", () => connectGoogleMaps($("apiKeyInput").value));
    $("apiKeyInput").addEventListener("keydown", (event) => {
      if (event.key === "Enter") connectGoogleMaps($("apiKeyInput").value);
    });
    $("copyCoords").addEventListener("click", async () => {
      const camera = getSelectedCamera();
      const coords = `${camera.lat.toFixed(6)}, ${camera.lng.toFixed(6)}`;
      try {
        await navigator.clipboard.writeText(coords);
        showToast("座標をコピーしました。");
      } catch {
        showToast(coords);
      }
    });
    $("locateButton").addEventListener("click", () => {
      if (state.mapSource === "image") {
        showToast("画像マップではカメラの座標検索はできません。画像上で位置を調整してください。");
        return;
      }
      const camera = getSelectedCamera();
      state.mapCenter = { lat: camera.lat, lng: camera.lng };
      if (state.mapsReady) syncGoogleMaps(true);
      else showToast(`${camera.name} は地図上に表示されています。`);
    });
    document.querySelectorAll(".map-zoom-controls button").forEach((button) => {
      button.addEventListener("click", () => {
        const zoomDirection = button.dataset.zoom === "in" ? 1 : -1;
        if (state.mapSource === "image") {
          state.imageScale = Math.max(0.5, Math.min(2.5, state.imageScale + zoomDirection * 0.1));
          controls.imageScale.value = state.imageScale;
          updateImageMapSettings();
        } else {
          state.mapZoom = Math.max(12, Math.min(21, state.mapZoom + zoomDirection));
          if (state.mapsReady) syncGoogleMaps(true);
        }
      });
    });
    $("satelliteTab").addEventListener("click", () => setActiveTab("satellite"));
    $("cameraTab").addEventListener("click", () => setActiveTab("camera"));
    $("resetButton").addEventListener("click", () => {
      for (const camera of state.cameras) {
        if (camera.marker) camera.marker.setMap(null);
        if (camera.coverage) camera.coverage.setMap(null);
      }
      state.cameras = [{
        id: "camera-1",
        name: "CAM 01",
        lat: defaultLocation.lat,
        lng: defaultLocation.lng,
        height: 6,
        fov: 90,
        pitch: 45,
        heading: 180,
        demoX: 49,
        demoY: 56
      }];
      state.selectedCameraId = "camera-1";
      state.nextCameraNumber = 2;
      state.mapZoom = 17;
      state.mapCenter = { ...defaultLocation };
      state.imageScale = 1;
      state.imageRotation = 0;
      controls.imageScale.value = 1;
      controls.imageRotation.value = 0;
      controls.location.value = "東京国際展示場";
      renderCameraOverlays();
      updateSelectedCameraView();
      if (state.mapsReady) syncGoogleMaps(true);
      $("topStatus").textContent = state.mapsReady ? "Google 航空写真でシミュレーション中" : "シミュレーション準備完了";
      showToast("初期設定に戻しました。");
    });
    window.addEventListener("resize", () => {
      updateImageMapGeometry();
      updateCameraOverlayStyles();
      if (state.mapsReady) syncGoogleMaps();
    });
    window.addEventListener("beforeunload", () => {
      if (state.mapImageObjectUrl) URL.revokeObjectURL(state.mapImageObjectUrl);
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
    $("loadSampleImageButton").hidden = !["localhost", "127.0.0.1"].includes(window.location.hostname);
    renderCameraOverlays();
    updateSelectedCameraView();
    setMapSource(state.mapSource);
    const savedKey = localStorage.getItem("parkscope-google-maps-key");
    if (savedKey) {
      $("apiKeyInput").value = savedKey;
      connectGoogleMaps(savedKey);
    }
  }

  start();
})();

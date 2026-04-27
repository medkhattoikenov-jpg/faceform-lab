const elements = {
  input: document.getElementById("photoInput"),
  uploadDropzone: document.getElementById("uploadDropzone"),
  statusBox: document.getElementById("statusBox"),
  previewCanvas: document.getElementById("previewCanvas"),
  previewEmpty: document.getElementById("previewEmpty"),
  resultsShell: document.getElementById("resultsShell"),
  scoreGrid: document.getElementById("scoreGrid"),
  overallScore: document.getElementById("overallScore"),
  overallVerdict: document.getElementById("overallVerdict"),
  overallRing: document.getElementById("overallRing"),
  tipsList: document.getElementById("tipsList"),
};

const ctx = elements.previewCanvas.getContext("2d");

const INDEX = {
  faceTop: 10,
  chin: 152,
  leftCheek: 234,
  rightCheek: 454,
  leftJaw: 172,
  rightJaw: 397,
  leftEyeOuter: 33,
  leftEyeInner: 133,
  rightEyeInner: 362,
  rightEyeOuter: 263,
  leftEyeTop: 159,
  leftEyeBottom: 145,
  rightEyeTop: 386,
  rightEyeBottom: 374,
  leftBrow: 105,
  rightBrow: 334,
  leftBrowOuter: 70,
  rightBrowOuter: 300,
  noseLeft: 98,
  noseRight: 327,
  noseTip: 4,
  noseBridge: 168,
  noseBase: 2,
  mouthLeft: 61,
  mouthRight: 291,
  upperLip: 13,
  lowerLip: 14,
};

const CRITERIA_ORDER = [
  "symmetry",
  "eyes",
  "brow",
  "jaw",
  "width",
  "vertical",
];

const TIPS = {
  symmetry:
    "Use a straight-on angle and relaxed expression. Slight head turns create asymmetry penalties fast.",
  eyes:
    "Keep the camera at eye level and avoid squinting. A bright front light usually improves eye harmony.",
  brow:
    "Sharper lighting from the front helps the brow-eye frame read more cleanly in a single photo.",
  jaw:
    "Raise the chin very slightly and use side-front lighting if you want the lower face to look more defined.",
  width:
    "Back the camera up a bit and avoid wide-angle closeups. Lens distortion can skew width ratios.",
  vertical:
    "A neutral head position matters here. Tilting forward or back can stretch the lower-third proportions.",
};

let faceMeshPromise = null;
let activeAnalysisToken = 0;

elements.input.addEventListener("change", handleFileSelection);
elements.uploadDropzone.addEventListener("dragover", handleDragOver);
elements.uploadDropzone.addEventListener("dragleave", handleDragLeave);
elements.uploadDropzone.addEventListener("drop", handleDrop);

async function handleFileSelection(event) {
  const [file] = event.target.files || [];
  event.target.value = "";
  if (!file) {
    return;
  }

  await analyzeFile(file);
}

async function analyzeFile(file) {
  const token = ++activeAnalysisToken;
  let image = null;

  if (!file.type.startsWith("image/")) {
    updateStatus("Please upload an image file.");
    return;
  }

  updateStatus("Loading image...");
  resetResults();

  try {
    image = await readFileAsImage(file);
    if (token !== activeAnalysisToken) {
      return;
    }

    elements.previewEmpty.classList.add("hidden");
    drawSourcePreview(image);
    updateStatus("Warming up the face model...");

    const faceMesh = await ensureFaceMesh();
    if (token !== activeAnalysisToken) {
      return;
    }

    updateStatus("Analyzing facial landmarks...");

    const landmarksResult = await detectLandmarks(faceMesh, image);
    if (token !== activeAnalysisToken) {
      return;
    }

    if (!landmarksResult) {
      throw new Error(
        "No clear face was detected. Try a sharper front-facing photo with better lighting.",
      );
    }

    const analysis = analyzeFace(landmarksResult.landmarks);
    drawPreview(image, landmarksResult.landmarks);
    renderResults(analysis, landmarksResult.multipleFaces);

    const statusText = landmarksResult.multipleFaces
      ? "Multiple faces detected. The largest face in the frame was analyzed."
      : "Analysis complete.";
    updateStatus(statusText);
  } catch (error) {
    console.error(error);
    updateStatus(error.message || "Analysis failed.");
    if (image) {
      drawSourcePreview(image);
    } else {
      drawEmptyCanvas();
    }
  }
}

function readFileAsImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file could not be loaded as an image."));
    };

    image.src = url;
  });
}

async function ensureFaceMesh() {
  if (faceMeshPromise) {
    return faceMeshPromise;
  }

  faceMeshPromise = new Promise((resolve, reject) => {
    if (typeof FaceMesh === "undefined") {
      reject(
        new Error(
          "The face model did not load. Check your internet connection and refresh the page.",
        ),
      );
      return;
    }

    const mesh = new FaceMesh({
      locateFile: (file) =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
    });

    mesh.setOptions({
      maxNumFaces: 3,
      refineLandmarks: true,
      minDetectionConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });

    resolve(mesh);
  });

  return faceMeshPromise;
}

function detectLandmarks(faceMesh, image) {
  return new Promise(async (resolve, reject) => {
    let settled = false;

    faceMesh.onResults((results) => {
      if (settled) {
        return;
      }
      settled = true;

      const faces = results.multiFaceLandmarks || [];
      if (!faces.length) {
        resolve(null);
        return;
      }

      const largestFace = faces.reduce((best, current) => {
        return getFaceArea(current) > getFaceArea(best) ? current : best;
      }, faces[0]);

      resolve({
        landmarks: largestFace,
        multipleFaces: faces.length > 1,
      });
    });

    try {
      await faceMesh.send({ image });
    } catch (error) {
      if (!settled) {
        settled = true;
        reject(
          new Error(
            "The face model could not analyze this image. Try a different photo or refresh the page.",
          ),
        );
      }
    }
  });
}

function handleDragOver(event) {
  event.preventDefault();
  elements.uploadDropzone.classList.add("active");
}

function handleDragLeave(event) {
  if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) {
    return;
  }
  elements.uploadDropzone.classList.remove("active");
}

async function handleDrop(event) {
  event.preventDefault();
  elements.uploadDropzone.classList.remove("active");
  const [file] = event.dataTransfer.files || [];
  if (!file) {
    return;
  }

  await analyzeFile(file);
}

function getFaceArea(landmarks) {
  const xs = landmarks.map((point) => point.x);
  const ys = landmarks.map((point) => point.y);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

function analyzeFace(landmarks) {
  const faceWidth = distance(landmarks[INDEX.leftCheek], landmarks[INDEX.rightCheek]);
  const faceHeight = distance(landmarks[INDEX.faceTop], landmarks[INDEX.chin]);
  const mouthCenter = midpoint(landmarks[INDEX.upperLip], landmarks[INDEX.lowerLip]);
  const leftEyeCenter = averagePoint([
    landmarks[INDEX.leftEyeOuter],
    landmarks[INDEX.leftEyeInner],
    landmarks[INDEX.leftEyeTop],
    landmarks[INDEX.leftEyeBottom],
  ]);
  const rightEyeCenter = averagePoint([
    landmarks[INDEX.rightEyeOuter],
    landmarks[INDEX.rightEyeInner],
    landmarks[INDEX.rightEyeTop],
    landmarks[INDEX.rightEyeBottom],
  ]);

  const shared = {
    landmarks,
    faceWidth,
    faceHeight,
    mouthCenter,
    leftEyeCenter,
    rightEyeCenter,
  };

  const criteria = {
    symmetry: computeSymmetry(shared),
    eyes: computeEyeHarmony(shared),
    brow: computeBrowFrame(shared),
    jaw: computeJawStructure(shared),
    width: computeFeatureWidthBalance(shared),
    vertical: computeVerticalBalance(shared),
  };

  const overall = Math.round(
    weightedAverage([
      [criteria.symmetry.score, 0.2],
      [criteria.eyes.score, 0.18],
      [criteria.brow.score, 0.12],
      [criteria.jaw.score, 0.18],
      [criteria.width.score, 0.16],
      [criteria.vertical.score, 0.16],
    ]),
  );

  return {
    overall,
    verdict: overallVerdict(overall),
    criteria: CRITERIA_ORDER.map((key) => ({
      key,
      ...criteria[key],
    })),
  };
}

function computeSymmetry({ landmarks, faceWidth }) {
  const midline = average([
    landmarks[INDEX.faceTop].x,
    landmarks[INDEX.noseBridge].x,
    landmarks[INDEX.noseTip].x,
    landmarks[INDEX.upperLip].x,
    landmarks[INDEX.chin].x,
  ]);

  const pairs = [
    [33, 263],
    [133, 362],
    [61, 291],
    [93, 323],
    [105, 334],
    [70, 300],
    [172, 397],
    [234, 454],
    [159, 386],
    [145, 374],
    [98, 327],
  ];

  const deviations = pairs.map(([leftIndex, rightIndex]) => {
    const left = landmarks[leftIndex];
    const right = landmarks[rightIndex];
    const mirroredGap = Math.abs((midline - left.x) - (right.x - midline));
    const verticalGap = Math.abs(left.y - right.y);
    const depthGap = Math.abs((left.z || 0) - (right.z || 0)) * 0.35;
    return Math.sqrt(mirroredGap ** 2 + verticalGap ** 2 + depthGap ** 2) / faceWidth;
  });

  const avgDeviation = average(deviations);
  const score = clampScore(100 - (avgDeviation / 0.08) * 100);

  return {
    title: "Symmetry",
    score,
    detail: scoreTone(
      score,
      "Left and right placement reads very even in this photo.",
      "The face stays fairly balanced, with small offsets that are normal in real photos.",
      "This shot shows some left-right drift, often caused by angle, expression, or lens position.",
    ),
    metric: `Average side mismatch: ${formatMetric(avgDeviation * 100, 1)}% of face width`,
  };
}

function computeEyeHarmony({
  landmarks,
  faceWidth,
  faceHeight,
  leftEyeCenter,
  rightEyeCenter,
}) {
  const leftEyeWidth = distance(landmarks[INDEX.leftEyeOuter], landmarks[INDEX.leftEyeInner]);
  const rightEyeWidth = distance(
    landmarks[INDEX.rightEyeOuter],
    landmarks[INDEX.rightEyeInner],
  );

  const leftOpen =
    distance(landmarks[INDEX.leftEyeTop], landmarks[INDEX.leftEyeBottom]) / leftEyeWidth;
  const rightOpen =
    distance(landmarks[INDEX.rightEyeTop], landmarks[INDEX.rightEyeBottom]) / rightEyeWidth;

  const avgOpen = average([leftOpen, rightOpen]);
  const opennessScore = targetScore(avgOpen, 0.3, 0.14);
  const balanceScore = clampScore(100 - (Math.abs(leftOpen - rightOpen) / 0.09) * 100);
  const alignmentScore = clampScore(
    100 - (Math.abs(leftEyeCenter.y - rightEyeCenter.y) / (faceHeight * 0.05)) * 100,
  );
  const spacing = distance(leftEyeCenter, rightEyeCenter) / faceWidth;
  const spacingScore = targetScore(spacing, 0.43, 0.12);

  const score = Math.round(
    weightedAverage([
      [opennessScore, 0.35],
      [balanceScore, 0.25],
      [alignmentScore, 0.2],
      [spacingScore, 0.2],
    ]),
  );

  return {
    title: "Eye Harmony",
    score,
    detail: scoreTone(
      score,
      "Eye opening, spacing, and levelness come through strongly here.",
      "The eyes read balanced overall, with only mild variation from side to side.",
      "The eye area is being affected by the current angle, squint, or lighting in this shot.",
    ),
    metric: `Average eye openness ratio: ${formatMetric(avgOpen, 2)}`,
  };
}

function computeBrowFrame({ landmarks, faceHeight }) {
  const leftGap =
    distance(landmarks[INDEX.leftBrow], landmarks[INDEX.leftEyeTop]) / faceHeight;
  const rightGap =
    distance(landmarks[INDEX.rightBrow], landmarks[INDEX.rightEyeTop]) / faceHeight;

  const leftEyeWidth = distance(landmarks[INDEX.leftEyeOuter], landmarks[INDEX.leftEyeInner]);
  const rightEyeWidth = distance(
    landmarks[INDEX.rightEyeOuter],
    landmarks[INDEX.rightEyeInner],
  );

  const leftTilt =
    (landmarks[INDEX.leftEyeInner].y - landmarks[INDEX.leftEyeOuter].y) / leftEyeWidth;
  const rightTilt =
    (landmarks[INDEX.rightEyeInner].y - landmarks[INDEX.rightEyeOuter].y) / rightEyeWidth;

  const gapScore = targetScore(average([leftGap, rightGap]), 0.1, 0.06);
  const gapBalance = clampScore(100 - (Math.abs(leftGap - rightGap) / 0.04) * 100);
  const tiltScore = targetScore(average([leftTilt, rightTilt]), 0.03, 0.08);
  const tiltBalance = clampScore(100 - (Math.abs(leftTilt - rightTilt) / 0.08) * 100);

  const score = Math.round(
    weightedAverage([
      [gapScore, 0.35],
      [gapBalance, 0.25],
      [tiltScore, 0.2],
      [tiltBalance, 0.2],
    ]),
  );

  return {
    title: "Brow Frame",
    score,
    detail: scoreTone(
      score,
      "The brow-to-eye spacing creates a crisp frame in this image.",
      "The brow frame reads balanced, though the photo still influences it quite a bit.",
      "The brow-eye relationship is being flattened or exaggerated by expression or camera angle here.",
    ),
    metric: `Outer-corner lift estimate: ${formatMetric(average([leftTilt, rightTilt]), 2)}`,
  };
}

function computeJawStructure({ landmarks, faceWidth, faceHeight, mouthCenter }) {
  const jawRatio =
    distance(landmarks[INDEX.leftJaw], landmarks[INDEX.rightJaw]) /
    distance(landmarks[INDEX.leftCheek], landmarks[INDEX.rightCheek]);
  const chinLength = distance(mouthCenter, landmarks[INDEX.chin]) / faceHeight;
  const jawBalance = clampScore(
    100 -
      (Math.abs(
        distance(landmarks[INDEX.chin], landmarks[INDEX.leftJaw]) -
          distance(landmarks[INDEX.chin], landmarks[INDEX.rightJaw]),
      ) /
        faceWidth /
        0.18) *
        100,
  );

  const ratioScore = targetScore(jawRatio, 0.84, 0.18);
  const chinScore = targetScore(chinLength, 0.24, 0.12);

  const score = Math.round(
    weightedAverage([
      [ratioScore, 0.45],
      [chinScore, 0.35],
      [jawBalance, 0.2],
    ]),
  );

  return {
    title: "Jawline Structure",
    score,
    detail: scoreTone(
      score,
      "The lower-face structure reads sharp and well supported in this frame.",
      "The jaw area looks reasonably balanced, with definition that could shift by lighting and pose.",
      "The lower face is not reading as strongly here, which often improves with chin angle and light direction.",
    ),
    metric: `Jaw-to-cheek width ratio: ${formatMetric(jawRatio, 2)}`,
  };
}

function computeFeatureWidthBalance({ landmarks, faceWidth }) {
  const innerEyeSpan =
    distance(landmarks[INDEX.leftEyeInner], landmarks[INDEX.rightEyeInner]) / faceWidth;
  const noseWidth =
    distance(landmarks[INDEX.noseLeft], landmarks[INDEX.noseRight]) / faceWidth;
  const mouthWidth =
    distance(landmarks[INDEX.mouthLeft], landmarks[INDEX.mouthRight]) / faceWidth;
  const mouthToNose = mouthWidth / noseWidth;

  const score = Math.round(
    weightedAverage([
      [targetScore(innerEyeSpan, 0.22, 0.09), 0.22],
      [targetScore(noseWidth, 0.21, 0.09), 0.22],
      [targetScore(mouthWidth, 0.38, 0.14), 0.26],
      [targetScore(mouthToNose, 1.85, 0.7), 0.3],
    ]),
  );

  return {
    title: "Feature Width Balance",
    score,
    detail: scoreTone(
      score,
      "The horizontal spacing of the eyes, nose, and mouth reads well proportioned.",
      "Feature widths feel fairly balanced, with small distortions that may just be from lens distance.",
      "The current lens or angle is likely stretching some of the width relationships in this photo.",
    ),
    metric: `Mouth-to-nose width ratio: ${formatMetric(mouthToNose, 2)}`,
  };
}

function computeVerticalBalance({
  landmarks,
  faceHeight,
  mouthCenter,
  leftEyeCenter,
  rightEyeCenter,
}) {
  const eyeLine = averagePoint([leftEyeCenter, rightEyeCenter]);
  const upperSegment = Math.abs(landmarks[INDEX.noseTip].y - eyeLine.y) / faceHeight;
  const middleSegment = Math.abs(mouthCenter.y - landmarks[INDEX.noseTip].y) / faceHeight;
  const lowerSegment = Math.abs(landmarks[INDEX.chin].y - mouthCenter.y) / faceHeight;
  const lowerRatio = middleSegment / lowerSegment;

  const score = Math.round(
    weightedAverage([
      [targetScore(upperSegment, 0.27, 0.12), 0.25],
      [targetScore(middleSegment, 0.12, 0.07), 0.25],
      [targetScore(lowerSegment, 0.23, 0.1), 0.25],
      [targetScore(lowerRatio, 0.52, 0.25), 0.25],
    ]),
  );

  return {
    title: "Vertical Balance",
    score,
    detail: scoreTone(
      score,
      "The eye, nose, mouth, and chin stack reads well balanced from top to bottom.",
      "Vertical spacing is solid, with small shifts that can come from head pitch.",
      "Head tilt or expression is making the vertical spacing less balanced in this image.",
    ),
    metric: `Mid-to-lower segment ratio: ${formatMetric(lowerRatio, 2)}`,
  };
}

function drawPreview(image, landmarks) {
  drawSourcePreview(image);

  const gradient = ctx.createLinearGradient(
    0,
    0,
    elements.previewCanvas.width,
    elements.previewCanvas.height,
  );
  gradient.addColorStop(0, "rgba(255, 138, 61, 0.85)");
  gradient.addColorStop(1, "rgba(95, 210, 199, 0.85)");

  ctx.lineWidth = Math.max(1.2, elements.previewCanvas.width / 720);
  ctx.strokeStyle = gradient;
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";

  drawPolyline(
    [
      10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379,
      378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
      162, 21, 54, 103, 67, 109,
    ].map((index) => landmarks[index]),
  );

  drawPolyline(
    [33, 159, 133, 145].map((index) => landmarks[index]),
  );
  drawPolyline([362, 386, 263, 374].map((index) => landmarks[index]));
  drawPolyline([61, 13, 291, 14, 61].map((index) => landmarks[index]));

  const highlighted = [
    INDEX.leftEyeOuter,
    INDEX.leftEyeInner,
    INDEX.rightEyeInner,
    INDEX.rightEyeOuter,
    INDEX.leftBrow,
    INDEX.rightBrow,
    INDEX.noseLeft,
    INDEX.noseRight,
    INDEX.noseTip,
    INDEX.mouthLeft,
    INDEX.mouthRight,
    INDEX.chin,
    INDEX.leftJaw,
    INDEX.rightJaw,
  ];

  highlighted.forEach((index) => {
    const point = landmarks[index];
    const x = point.x * elements.previewCanvas.width;
    const y = point.y * elements.previewCanvas.height;

    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, elements.previewCanvas.width / 260), 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawSourcePreview(image) {
  elements.previewCanvas.width = image.naturalWidth || image.width;
  elements.previewCanvas.height = image.naturalHeight || image.height;
  ctx.clearRect(0, 0, elements.previewCanvas.width, elements.previewCanvas.height);
  ctx.drawImage(image, 0, 0, elements.previewCanvas.width, elements.previewCanvas.height);
}

function drawPolyline(points, closePath = true) {
  if (!points.length) {
    return;
  }

  ctx.beginPath();
  ctx.moveTo(
    points[0].x * elements.previewCanvas.width,
    points[0].y * elements.previewCanvas.height,
  );

  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(
      points[index].x * elements.previewCanvas.width,
      points[index].y * elements.previewCanvas.height,
    );
  }

  if (closePath) {
    ctx.closePath();
  }

  ctx.stroke();
}

function renderResults(analysis, multipleFaces) {
  elements.resultsShell.classList.remove("hidden");
  elements.scoreGrid.innerHTML = "";
  elements.tipsList.innerHTML = "";

  elements.overallScore.textContent = analysis.overall;
  elements.overallVerdict.textContent = multipleFaces
    ? `${analysis.verdict}. Largest face selected.`
    : analysis.verdict;
  elements.overallRing.style.setProperty(
    "--score-angle",
    `${Math.round((analysis.overall / 100) * 360)}deg`,
  );

  analysis.criteria.forEach((criterion) => {
    const card = document.createElement("article");
    card.className = "score-card";
    card.innerHTML = `
      <div class="score-card-header">
        <h3>${criterion.title}</h3>
        <span class="score-number">${criterion.score}</span>
      </div>
      <div class="score-bar">
        <div class="score-bar-fill" style="width: ${criterion.score}%"></div>
      </div>
      <p>${criterion.detail}</p>
      <div class="score-metric">${criterion.metric}</div>
    `;
    elements.scoreGrid.appendChild(card);
  });

  const weakest = [...analysis.criteria].sort((a, b) => a.score - b.score).slice(0, 3);
  weakest.forEach((criterion) => {
    const tip = document.createElement("li");
    tip.textContent = TIPS[criterion.key];
    elements.tipsList.appendChild(tip);
  });
}

function resetResults() {
  elements.resultsShell.classList.add("hidden");
  elements.scoreGrid.innerHTML = "";
  elements.tipsList.innerHTML = "";
}

function drawEmptyCanvas() {
  ctx.clearRect(0, 0, elements.previewCanvas.width, elements.previewCanvas.height);
  elements.previewEmpty.classList.remove("hidden");
}

function updateStatus(message) {
  elements.statusBox.textContent = message;
}

function targetScore(value, target, tolerance) {
  return clampScore(100 - (Math.abs(value - target) / tolerance) * 100);
}

function weightedAverage(entries) {
  let weightedTotal = 0;
  let weightTotal = 0;

  entries.forEach(([value, weight]) => {
    weightedTotal += value * weight;
    weightTotal += weight;
  });

  return weightedTotal / weightTotal;
}

function scoreTone(score, strong, medium, soft) {
  if (score >= 80) {
    return strong;
  }
  if (score >= 62) {
    return medium;
  }
  return soft;
}

function overallVerdict(score) {
  if (score >= 85) {
    return "Strong overall harmony in this photo";
  }
  if (score >= 72) {
    return "Balanced look with several strong markers";
  }
  if (score >= 60) {
    return "Solid base, with room for a cleaner photo read";
  }
  return "The current photo is working against the score more than helping it";
}

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: ((a.z || 0) + (b.z || 0)) / 2,
  };
}

function averagePoint(points) {
  const totals = points.reduce(
    (accumulator, point) => {
      accumulator.x += point.x;
      accumulator.y += point.y;
      accumulator.z += point.z || 0;
      return accumulator;
    },
    { x: 0, y: 0, z: 0 },
  );

  return {
    x: totals.x / points.length,
    y: totals.y / points.length,
    z: totals.z / points.length,
  };
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function formatMetric(value, digits) {
  return Number(value).toFixed(digits);
}

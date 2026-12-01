// A variable to initialize the Image Classifier
let classifier;

// paste your URL from teachable machine in the quotes below!
let imageModelURL = "https://teachablemachine.withgoogle.com/models/UsO_dyTcG/";

// A variable to hold the video we want to classify
let video;

// Variable for displaying the results on the canvas
let label = "Model loading...";

let handPose; // model
let hands = []; // hands array
let ripples = [];
let thisCol = "white";

async function setup() {
  // load the classifier model
  classifier = await ml5.imageClassifier(imageModelURL);
  // Load the handPose model
  handPose = await ml5.handPose({ maxHands: 1, flipped: true });

  createCanvas(800, 600);

  // Create the webcam video and hide it
  video = createCapture(VIDEO, { flipped: true });
  video.size(800, 600);
  video.hide();

  // Start detecting objects in the video
  classifier.classifyStart(video, gotResult);
  // start detecting hands from the video
  handPose.detectStart(video, gotHands);

  textSize(32);
}

function draw() {
  // Each video frame is painted on the canvas
  image(video, 0, 0);
  // draw ripples, but not the points
  if (hands.length > 0) {
    let fingerX = hands[0].index_finger_tip.x;
    let fingerY = hands[0].index_finger_tip.y;
    let thumbX = hands[0].thumb_tip.x;
    let thumbY = hands[0].thumb_tip.y;

    // are the fingers close together?
    if (dist(fingerX, fingerY, thumbX, thumbY) < 30) {
      let centerX = (fingerX + thumbX) / 2;
      let centerY = (fingerY + thumbY) / 2;
      ripples.push(new RippleSet(centerX, centerY, thisCol));
    }
  }

  for (let i = ripples.length - 1; i >= 0; i--) {
    ripples[i].update();
    ripples[i].display();

    if (ripples[i].isFinished()) {
      ripples.splice(i, 1);
    }
  }

  // Printing class with the highest probability on the canvas
  noStroke();

  fill(0, 0, 0);
  rect(0, 0, width, 60);
  fill("magenta");
  text(label, 20, 40);
}

// A function to run when we get the results
function gotResult(results) {
  // Update label variable which is displayed on the canvas
  label = results[0].label;
  thisCol = label;
}

// Callback function for when handPose outputs data
function gotHands(results) {
  // save the output to the hands variable
  hands = results;
}

class RippleSet {
  constructor(_x, _y, _col) {
    this.x = _x;
    this.y = _y;
    this.count = floor(random(4, 10));
    this.lifespan = floor(random(30, 50));
    this.age = 0; // Current age in frames
    this.maxRadius = floor(random(30, 100));
    this.ringSpacing = floor(random(5, 16));
    this.color = _col;
  }

  update() {
    this.age++;
  }

  display() {
    noFill();
    strokeWeight(2);

    let progress = constrain(this.age / this.lifespan, 0, 1);

    for (let i = 0; i < this.count; i++) {
      let baseRadius = progress * this.maxRadius;
      let diameter = max(0, (baseRadius - i * this.ringSpacing) * 2);

      if (diameter > 0) {
        stroke(this.color);
        ellipse(this.x, this.y, diameter, diameter);
      }
    }
  }

  isFinished() {
    return this.age >= this.lifespan;
  }
}

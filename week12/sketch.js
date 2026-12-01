let classifier;
let imageModelURL = "https://teachablemachine.withgoogle.com/models/sycM5Gfgf/";

let cakes = [];
let trees = [];
let questions = [];

let totalRounds = 10;
let currentRound = 0;

let humanScore = 0;
let aiScore = 0;

let humanAnswer = "";
let aiAnswer = "";
let aiConfidence = 0;

let gameState = "start";

let cakeButton;
let treeButton;
let nextButton;

let challengeImage;
let levelName = "";

async function setup() {
  // load the classifier model

  classifier = await ml5.imageClassifier(imageModelURL);

  // load images

  for (let i = 1; i <= 10; i++) {
    let cakeImage = await loadImage("images/cake/" + i + ".jpg");
    let treeImage = await loadImage("images/tree/" + i + ".jpg");

    cakes.push({
      img: cakeImage,
      answer: "Cake",
    });

    trees.push({
      img: treeImage,
      answer: "Tree",
    });
  }

  createCanvas(windowWidth, windowHeight);

  textFont("Science Gothic");
  textAlign(CENTER, CENTER);
  imageMode(CENTER);

  cakeButton = createButton("1 · CAKE");
  cakeButton.mousePressed(chooseCake);

  treeButton = createButton("2 · TREE");
  treeButton.mousePressed(chooseTree);

  nextButton = createButton("START GAME");
  nextButton.mousePressed(nextAction);

  updateButtons();
}

function draw() {
  background("#F4EFE6");

  fill("#29251F");
  textStyle(BOLD);
  textSize(min(48, width / 10));
  text("CAKE OR TREE?", width / 2, height * 0.08);

  textStyle(NORMAL);
  textSize(14);
  text("HUMAN VS. AI", width / 2, height * 0.14);

  if (gameState === "start") {
    drawStartScreen();
  } else if (gameState === "end") {
    drawEndScreen();
  } else {
    drawGame();
  }
}

function drawStartScreen() {
  textSize(min(32, width / 13));
  text("Is this a cake or a tree?", width / 2, height * 0.4);
}

function startGame() {
  humanScore = 0;
  aiScore = 0;
  currentRound = 0;
  questions = [];

  let shuffledCakes = shuffle(cakes);
  let shuffledTrees = shuffle(trees);

  // pick 5 cakes and 5 trees for the game

  for (let i = 0; i < 5; i++) {
    questions.push(shuffledCakes[i]);
    questions.push(shuffledTrees[i]);
  }

  questions = shuffle(questions);

  startRound();
}

function startRound() {
  humanAnswer = "";
  aiAnswer = "";
  aiConfidence = 0;

  gameState = "loading";

  updateButtons();
  prepareImage();

  //give AI the image to play
  classifier.classify(challengeImage, gotResult);
}

function prepareImage() {
  let original = questions[currentRound].img;
  let zoom = 1;

  if (currentRound === 0) {
    zoom = 1;
    levelName = "Original";
  } else if (currentRound < 3) {
    zoom = 2;
    levelName = "Zoom 2x";
  } else if (currentRound < 5) {
    zoom = 3;
    levelName = "Zoom 3x + Grayscale";
  } else if (currentRound < 7) {
    zoom = 5;
    levelName = "Zoom 5x + Grayscale";
  } else if (currentRound < 9) {
    zoom = 8;
    levelName = "Zoom 8x + Grayscale";
  } else {
    zoom = 10;
    levelName = "Zoom 10x + Grayscale";
  }

  let cropWidth = floor(original.width / zoom);
  let cropHeight = floor(original.height / zoom);

  //center of the cropped image
  let x = floor((original.width - cropWidth) / 2);
  let y = floor((original.height - cropHeight) / 2);

  challengeImage = original.get(x, y, cropWidth, cropHeight);

  if (currentRound >= 3) {
    challengeImage.filter(GRAY);
  }
}

//get ai answers
function gotResult(results) {
  aiAnswer = results[0].label;
  aiConfidence = results[0].confidence;

  gameState = "playing";

  updateButtons();
}

//show the orig image
function showImage(img, x, y, maxWidth, maxHeight) {
  let imageScale = min(maxWidth / img.width, maxHeight / img.height);

  let imageWidth = img.width * imageScale;
  let imageHeight = img.height * imageScale;

  image(img, x, y, imageWidth, imageHeight);
}

function drawGame() {
  fill("#29251F");
  textSize(15);

  text(
    "ROUND " + (currentRound + 1) + " / " + totalRounds,
    width / 2,
    height * 0.18
  );

  text(levelName, width / 2, height * 0.22);

  //players score

  fill("#426B9A");
  textSize(20);
  text("You  " + humanScore, width * 0.22, height * 0.26);

  //AI score

  fill("#B66A36");
  text("AI  " + aiScore, width * 0.78, height * 0.26);

  // display image

  if (gameState === "result") {
    showImage(
      questions[currentRound].img,
      width / 2,
      height * 0.48,
      width * 0.88,
      height * 0.36
    );
  } else {
    showImage(
      challengeImage,
      width / 2,
      height * 0.48,
      width * 0.88,
      height * 0.36
    );
  }

  fill("#29251F");
  textSize(18);

  if (gameState === "loading") {
    text("AI is thinking...", width / 2, height * 0.73);
  } else if (gameState === "playing") {
    text("What are you looking at?", width / 2, height * 0.73);
  } else if (gameState === "result") {
    drawResult();
  }
}

function drawResult() {
  let correct = questions[currentRound].answer;

  fill("#29251F");
  textStyle(BOLD);
  textSize(22);

  text("Correct answer: " + correct, width / 2, height * 0.7);

  textStyle(NORMAL);
  textSize(16);

  //player's answer

  if (humanAnswer === correct) {
    fill("#39804A");
  } else {
    fill("#C44747");
  }

  text("You: " + humanAnswer, width * 0.25, height * 0.77);

  //ai's answer

  if (aiAnswer === correct) {
    fill("#39804A");
  } else {
    fill("#C44747");
  }

  text("AI: " + aiAnswer, width * 0.75, height * 0.77);

  textSize(13);

  text(
    "Confidence: " + round(aiConfidence * 100) + "%",
    width * 0.75,
    height * 0.8
  );
}

// players answers options clicked
function chooseCake() {
  checkAnswer("Cake");
}

function chooseTree() {
  checkAnswer("Tree");
}

// check answers and update scores
function checkAnswer(answer) {
  if (gameState === "playing") {
    humanAnswer = answer;

    let correct = questions[currentRound].answer;

    if (humanAnswer === correct) {
      humanScore++;
    }

    if (aiAnswer === correct) {
      aiScore++;
    }

    gameState = "result";

    updateButtons();
  }
}

function nextAction() {
  if (gameState === "start") {
    startGame();
  } else if (gameState === "result") {
    currentRound++;

    if (currentRound === totalRounds) {
      gameState = "end";
      updateButtons();
    } else {
      startRound();
    }
  } else if (gameState === "end") {
    startGame();
  }
}

function drawEndScreen() {
  fill("#29251F");
  textSize(min(48, width / 10));
  textStyle(BOLD);

  if (humanScore > aiScore) {
    text("You WIN!", width / 2, height * 0.36);
  } else if (aiScore > humanScore) {
    text("AI WINS!", width / 2, height * 0.36);
  } else {
    text("IT'S A TIE!", width / 2, height * 0.36);
  }

  textStyle(NORMAL);
  textSize(22);

  fill("#426B9A");
  text("You: " + humanScore + " / " + totalRounds, width / 2, height * 0.48);

  fill("#B66A36");
  text("AI: " + aiScore + " / " + totalRounds, width / 2, height * 0.56);
}

function updateButtons() {
  cakeButton.hide();
  treeButton.hide();
  nextButton.hide();

  let buttonWidth = min(160, width * 0.42);
  let buttonHeight = 44;

  cakeButton.size(buttonWidth, buttonHeight);
  treeButton.size(buttonWidth, buttonHeight);
  nextButton.size(buttonWidth, buttonHeight);

  cakeButton.position(width / 2 - buttonWidth - 8, height * 0.85);

  treeButton.position(width / 2 + 8, height * 0.85);

  nextButton.position(width / 2 - buttonWidth / 2, height * 0.85);

  if (gameState === "start") {
    nextButton.html("START GAME");

    nextButton.position(width / 2 - buttonWidth / 2, height * 0.68);

    nextButton.show();
  } else if (gameState === "playing") {
    cakeButton.show();
    treeButton.show();
  } else if (gameState === "result") {
    if (currentRound === totalRounds - 1) {
      nextButton.html("FINAL SCORE");
    } else {
      nextButton.html("NEXT ROUND");
    }

    nextButton.show();
  } else if (gameState === "end") {
    nextButton.html("PLAY AGAIN");

    nextButton.position(width / 2 - buttonWidth / 2, height * 0.68);

    nextButton.show();
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  updateButtons(); //resposive
}

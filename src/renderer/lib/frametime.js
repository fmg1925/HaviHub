// Time between two frames, for what moves by itself (the 3D sky, the
// fireworks). A frame's time is when the screen began it, which can be a
// little before the performance.now() a scene kept when it started: the
// difference can be negative, and a spark with a negative age has no picture.

// → seconds since the last frame: never less than 0, nor more than `most`
export function frameSeconds(now, last, most = 0.1) {
  const s = (now - last) / 1000;
  return s > 0 ? Math.min(most, s) : 0; // (NaN too)
}

// Which of the game's eight sparks (spark_0…7) a spark is drawn with: 7, the
// biggest, when it is born, 0 as it goes out. life: from 0 to 1
export function sparkFrame(life) {
  return 7 - Math.min(7, Math.max(0, Math.floor(life * 8) || 0));
}

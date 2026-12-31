(function () {
  'use strict';
  // 旧站开屏加载动画（纸艺四叶风车 + 花屑/星屑喷射）复刻版
  // 在页面主体渲染前立即插入固定遮罩，模板渲染完成后由 data-cathi-ready=1 关闭
  var dark = false;
  try {
    var saved = window.localStorage.getItem('forum_theme');
    if (saved === 'dark' || saved === 'light') {
      dark = saved === 'dark';
    } else {
      var hour = new Date().getHours();
      dark = hour >= 19 || hour < 7;
    }
  } catch (e) {
    var hour2 = new Date().getHours();
    dark = hour2 >= 19 || hour2 < 7;
  }
  window.__cathiDark = dark;
  var docEl = document.documentElement;
  docEl.setAttribute('data-theme', dark ? 'dark' : 'light');
  docEl.classList.add('cathi-booting');
  if (dark) docEl.classList.add('cathi-burst-dark');
  try {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#12151A' : '#ffffff');
  } catch (e) {}

var S="<svg class=\"bb-scene\" aria-hidden=\"true\" focusable=\"false\"><defs><path id=\"bb59-petal\" d=\"M0 0Q-3.7-3.8-1.2-7Q1-9 2.2-6.2Q3.1-3.6 0 0Z\"/><path id=\"bb59-star\" d=\"M0-9L2.4-2.9L8.9-2.9L3.8 1.1L5.7 7.7L0 3.9L-5.7 7.7L-3.8 1.1L-8.9-2.9L-2.4-2.9Z\"/><g id=\"bb59-spark\"><use href=\"#bb59-star\"/><circle r=\"1.05\" fill=\"#fff\" opacity=\".85\"/></g><g id=\"bb59-flower\"><use href=\"#bb59-petal\" transform=\"rotate(0)\"/><use href=\"#bb59-petal\" transform=\"rotate(72)\"/><use href=\"#bb59-petal\" transform=\"rotate(144)\"/><use href=\"#bb59-petal\" transform=\"rotate(216)\"/><use href=\"#bb59-petal\" transform=\"rotate(288)\"/><circle r=\"1.25\" fill=\"#ffdb74\"/></g><clipPath id=\"bb60-clip0\"><use href=\"#bb60-face0\"/></clipPath><clipPath id=\"bb60-clip1\"><use href=\"#bb60-face1\"/></clipPath><clipPath id=\"bb60-clip2\"><use href=\"#bb60-face2\"/></clipPath><clipPath id=\"bb60-clip3\"><use href=\"#bb60-face3\"/></clipPath><g id=\"bb59-dust0\"><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(-51 -41) rotate(0) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(-4 -28) rotate(53) scale(0.5)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(43 11) rotate(106) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(-13 -7) rotate(159) scale(0.5)\"/><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"translate(34 1) rotate(212) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"translate(-22 35) rotate(265) scale(0.5)\"/><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(25 12) rotate(318) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(-31 15) rotate(371) scale(0.5)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(16 -39) rotate(424) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(-40 16) rotate(477) scale(0.5)\"/><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"translate(7 14) rotate(530) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"translate(-49 38) rotate(583) scale(0.5)\"/><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(-2 5) rotate(636) scale(0.2)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(45 -2) rotate(689) scale(0.5)\"/></g><g id=\"bb59-dust1\"><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(-32 -41) rotate(0) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(15 -21) rotate(53) scale(0.6)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(-41 25) rotate(106) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"translate(6 14) rotate(159) scale(0.6)\"/><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"translate(-50 29) rotate(212) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(-3 -13) rotate(265) scale(0.6)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(44 -29) rotate(318) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(-12 -19) rotate(371) scale(0.6)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(35 17) rotate(424) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"translate(-21 -4) rotate(477) scale(0.6)\"/><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"translate(26 1) rotate(530) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(-30 32) rotate(583) scale(0.6)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(17 6) rotate(636) scale(0.3)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(-39 6) rotate(689) scale(0.6)\"/></g><g id=\"bb59-dust2\"><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(-13 -41) rotate(0) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(34 -14) rotate(53) scale(0.7)\"/><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"translate(-22 39) rotate(106) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"translate(25 35) rotate(159) scale(0.7)\"/><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(-31 -26) rotate(212) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(16 22) rotate(265) scale(0.7)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(-40 13) rotate(318) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(7 30) rotate(371) scale(0.7)\"/><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"translate(-49 -10) rotate(424) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"translate(-2 -24) rotate(477) scale(0.7)\"/><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"translate(45 -12) rotate(530) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"translate(-11 26) rotate(583) scale(0.7)\"/><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"translate(36 7) rotate(636) scale(0.4)\"/><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"translate(-20 14) rotate(689) scale(0.7)\"/></g><g id=\"bb59-sdust0\"><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(-51 -41) rotate(0) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(-4 -28) rotate(53) scale(0.575)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(43 11) rotate(106) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(-13 -7) rotate(159) scale(0.575)\"/><use href=\"#bb59-star\" fill=\"#FFFFFF\" transform=\"translate(34 1) rotate(212) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#C6FF9E\" transform=\"translate(-22 35) rotate(265) scale(0.575)\"/><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(25 12) rotate(318) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(-31 15) rotate(371) scale(0.575)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(16 -39) rotate(424) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(-40 16) rotate(477) scale(0.575)\"/><use href=\"#bb59-star\" fill=\"#FFFFFF\" transform=\"translate(7 14) rotate(530) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#C6FF9E\" transform=\"translate(-49 38) rotate(583) scale(0.575)\"/><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(-2 5) rotate(636) scale(0.23)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(45 -2) rotate(689) scale(0.575)\"/></g><g id=\"bb59-sdust1\"><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(-32 -41) rotate(0) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(15 -21) rotate(53) scale(0.69)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(-41 25) rotate(106) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#FFFFFF\" transform=\"translate(6 14) rotate(159) scale(0.69)\"/><use href=\"#bb59-star\" fill=\"#C6FF9E\" transform=\"translate(-50 29) rotate(212) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(-3 -13) rotate(265) scale(0.69)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(44 -29) rotate(318) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(-12 -19) rotate(371) scale(0.69)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(35 17) rotate(424) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#FFFFFF\" transform=\"translate(-21 -4) rotate(477) scale(0.69)\"/><use href=\"#bb59-star\" fill=\"#C6FF9E\" transform=\"translate(26 1) rotate(530) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(-30 32) rotate(583) scale(0.69)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(17 6) rotate(636) scale(0.345)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(-39 6) rotate(689) scale(0.69)\"/></g><g id=\"bb59-sdust2\"><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(-13 -41) rotate(0) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(34 -14) rotate(53) scale(0.805)\"/><use href=\"#bb59-star\" fill=\"#FFFFFF\" transform=\"translate(-22 39) rotate(106) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#C6FF9E\" transform=\"translate(25 35) rotate(159) scale(0.805)\"/><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(-31 -26) rotate(212) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(16 22) rotate(265) scale(0.805)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(-40 13) rotate(318) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(7 30) rotate(371) scale(0.805)\"/><use href=\"#bb59-star\" fill=\"#FFFFFF\" transform=\"translate(-49 -10) rotate(424) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#C6FF9E\" transform=\"translate(-2 -24) rotate(477) scale(0.805)\"/><use href=\"#bb59-star\" fill=\"#FFF6C8\" transform=\"translate(45 -12) rotate(530) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#FFD977\" transform=\"translate(-11 26) rotate(583) scale(0.805)\"/><use href=\"#bb59-star\" fill=\"#8BFFE0\" transform=\"translate(36 7) rotate(636) scale(0.46)\"/><use href=\"#bb59-star\" fill=\"#93DBFF\" transform=\"translate(-20 14) rotate(689) scale(0.805)\"/></g></defs><svg x=\"50%\" y=\"50%\" width=\"100%\" height=\"100%\" overflow=\"visible\"><g class=\"bb-far\"><g class=\"bb-flight\" style=\"--dx:-42vw;--dy:-25vh;--arc:-27vw;--lift:-18.75vh;--sx:-8vmin;--sy:-7vmin;--delay:2.5s;--time:5.45s;--turn:81deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(0) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(0) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-34vw;--dy:2vh;--arc:-23vw;--lift:-7.14vh;--sx:-1vmin;--sy:6vmin;--delay:4.25s;--time:5.45s;--turn:128deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(39) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(39) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-21vw;--dy:-15vh;--arc:-16.5vw;--lift:-14.45vh;--sx:6vmin;--sy:4vmin;--delay:2.75s;--time:5.45s;--turn:175deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(78) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(78) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-7vw;--dy:-29vh;--arc:-9.5vw;--lift:-20.47vh;--sx:-4vmin;--sy:2vmin;--delay:4.5s;--time:5.45s;--turn:222deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(117) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(117) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:8vw;--dy:-16vh;--arc:-2vw;--lift:-14.88vh;--sx:3vmin;--sy:0vmin;--delay:3s;--time:5.45s;--turn:269deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(156) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(156) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:17vw;--dy:-5vh;--arc:2.5vw;--lift:-10.15vh;--sx:-7vmin;--sy:-2vmin;--delay:4.75s;--time:5.45s;--turn:316deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(195) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(195) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:28vw;--dy:-10vh;--arc:8vw;--lift:-12.3vh;--sx:0vmin;--sy:-4vmin;--delay:3.25s;--time:5.45s;--turn:363deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(234) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(234) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:39vw;--dy:-3vh;--arc:13.5vw;--lift:-9.29vh;--sx:7vmin;--sy:-6vmin;--delay:5s;--time:5.45s;--turn:410deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(273) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(273) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:47vw;--dy:4vh;--arc:17.5vw;--lift:-6.28vh;--sx:-3vmin;--sy:7vmin;--delay:3.5s;--time:5.45s;--turn:457deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(312) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(312) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:33vw;--dy:8vh;--arc:10.5vw;--lift:-4.56vh;--sx:4vmin;--sy:5vmin;--delay:5.25s;--time:5.45s;--turn:504deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(351) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(351) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:22vw;--dy:13vh;--arc:5vw;--lift:-2.41vh;--sx:-6vmin;--sy:3vmin;--delay:3.75s;--time:5.45s;--turn:551deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(390) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(390) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:43vw;--dy:17vh;--arc:15.5vw;--lift:-0.69vh;--sx:1vmin;--sy:1vmin;--delay:5.5s;--time:5.45s;--turn:598deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(429) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(429) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:30vw;--dy:23vh;--arc:9vw;--lift:1.89vh;--sx:8vmin;--sy:-1vmin;--delay:4s;--time:5.45s;--turn:645deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(468) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(468) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:49vw;--dy:27vh;--arc:18.5vw;--lift:3.61vh;--sx:-2vmin;--sy:-3vmin;--delay:2.5s;--time:5.45s;--turn:692deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(507) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(507) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:13vw;--dy:33vh;--arc:0.5vw;--lift:6.19vh;--sx:5vmin;--sy:-5vmin;--delay:4.25s;--time:5.45s;--turn:739deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(546) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(546) scale(0.76)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:36vw;--dy:38vh;--arc:12vw;--lift:8.34vh;--sx:-5vmin;--sy:-7vmin;--delay:2.75s;--time:5.45s;--turn:786deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(585) scale(0.76)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(585) scale(0.76)\"/></g></g></g></g></svg><svg class=\"bb-core\" width=\"100%\" height=\"100%\" viewBox=\"-270 -360 540 720\" overflow=\"visible\"><g transform=\"translate(0 -16)\"><g class=\"bb-rig\"><path class=\"bb-stick\" d=\"M0 0L-165 1900\" stroke-width=\"1\"/><g class=\"bb-blades\"><g transform=\"scale(.6) translate(-301.5 -317)\" stroke-linejoin=\"round\" stroke-linecap=\"round\"><g class=\"bb-fold\"><path d=\"M300 316L283 261L356 222Q340 259 314 310Z\" transform=\"rotate(0 300 316)\"/><path d=\"M300 316L283 261L356 222Q340 259 314 310Z\" transform=\"rotate(90 300 316)\"/><path d=\"M300 316L283 261L356 222Q340 259 314 310Z\" transform=\"rotate(180 300 316)\"/><path d=\"M300 316L283 261L356 222Q340 259 314 310Z\" transform=\"rotate(270 300 316)\"/></g><g class=\"bb-face\" stroke-width=\"1.45\"><path id=\"bb60-face0\" d=\"M300 313C275 302 235 287 221 273C196 250 221 228 251 152L292 253Z\" transform=\"rotate(0 300 316)\"/><path id=\"bb60-face1\" d=\"M300 313C275 302 235 287 221 273C196 250 221 228 251 152L292 253Z\" transform=\"rotate(90 300 316)\"/><path id=\"bb60-face2\" d=\"M300 313C275 302 235 287 221 273C196 250 221 228 251 152L292 253Z\" transform=\"rotate(180 300 316)\"/><path id=\"bb60-face3\" d=\"M300 313C275 302 235 287 221 273C196 250 221 228 251 152L292 253Z\" transform=\"rotate(270 300 316)\"/></g><g class=\"bb-vein\" stroke-opacity=\".72\" stroke-width=\"1.22\"><path d=\"M251 152Q272 242 300 316\" transform=\"rotate(0 300 316)\"/><path d=\"M251 152Q272 242 300 316\" transform=\"rotate(90 300 316)\"/><path d=\"M251 152Q272 242 300 316\" transform=\"rotate(180 300 316)\"/><path d=\"M251 152Q272 242 300 316\" transform=\"rotate(270 300 316)\"/></g></g></g><circle class=\"bb-pin\" r=\"2.7\"/></g><g class=\"bb-shed\" aria-hidden=\"true\"></g></g></svg><svg x=\"50%\" y=\"50%\" width=\"100%\" height=\"100%\" overflow=\"visible\"><g class=\"bb-mid\"><g class=\"bb-flight\" style=\"--dx:-46vw;--dy:7vh;--arc:-29vw;--lift:-4.99vh;--sx:-8vmin;--sy:-7vmin;--delay:1.8s;--time:5.6s;--turn:81deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(0) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(0) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-31vw;--dy:-39vh;--arc:-21.5vw;--lift:-24.77vh;--sx:-1vmin;--sy:6vmin;--delay:3.55s;--time:5.6s;--turn:128deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(39) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(39) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-16vw;--dy:33vh;--arc:-14vw;--lift:6.19vh;--sx:6vmin;--sy:4vmin;--delay:2.05s;--time:5.6s;--turn:175deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(78) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(78) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:2vw;--dy:-44vh;--arc:-5vw;--lift:-26.92vh;--sx:-4vmin;--sy:2vmin;--delay:3.8s;--time:5.6s;--turn:222deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(117) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(117) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:26vw;--dy:-28vh;--arc:7vw;--lift:-20.04vh;--sx:3vmin;--sy:0vmin;--delay:2.3s;--time:5.6s;--turn:269deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(156) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(156) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:41vw;--dy:-18vh;--arc:14.5vw;--lift:-15.74vh;--sx:-7vmin;--sy:-2vmin;--delay:4.05s;--time:5.6s;--turn:316deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(195) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(195) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:47vw;--dy:11vh;--arc:17.5vw;--lift:-3.27vh;--sx:0vmin;--sy:-4vmin;--delay:2.55s;--time:5.6s;--turn:363deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust0\" transform=\"rotate(234) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust0\" transform=\"rotate(234) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:32vw;--dy:30vh;--arc:10vw;--lift:4.9vh;--sx:7vmin;--sy:-6vmin;--delay:4.3s;--time:5.6s;--turn:410deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust1\" transform=\"rotate(273) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust1\" transform=\"rotate(273) scale(1.24)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:8vw;--dy:43vh;--arc:-2vw;--lift:10.49vh;--sx:-3vmin;--sy:7vmin;--delay:2.8s;--time:5.6s;--turn:457deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-dust2\" transform=\"rotate(312) scale(1.24)\"/></g><g class=\"bb-night\"><use href=\"#bb59-sdust2\" transform=\"rotate(312) scale(1.24)\"/></g></g></g></g><g class=\"bb-near\"><g class=\"bb-flight\" style=\"--dx:-51vw;--dy:-33vh;--arc:-31.5vw;--lift:-22.19vh;--sx:-8vmin;--sy:-7vmin;--delay:1.3s;--time:4.8s;--turn:81deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"scale(1.5)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#FFF6C8\" transform=\"scale(1.5)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:43vw;--dy:-47vh;--arc:15.5vw;--lift:-28.21vh;--sx:-1vmin;--sy:6vmin;--delay:3.05s;--time:4.8s;--turn:128deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"scale(2.3)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#FFD977\" transform=\"scale(2.3)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-47vw;--dy:21vh;--arc:-29.5vw;--lift:1.03vh;--sx:6vmin;--sy:4vmin;--delay:1.55s;--time:4.8s;--turn:175deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#36c99e\" transform=\"scale(3.1)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#8BFFE0\" transform=\"scale(3.1)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:50vw;--dy:9vh;--arc:19vw;--lift:-4.13vh;--sx:-4vmin;--sy:2vmin;--delay:3.3s;--time:4.8s;--turn:222deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#3998d4\" transform=\"scale(3.9)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#93DBFF\" transform=\"scale(3.9)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:9vw;--dy:54vh;--arc:-1.5vw;--lift:15.22vh;--sx:3vmin;--sy:0vmin;--delay:1.8s;--time:4.8s;--turn:269deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#ee923b\" transform=\"scale(1.5)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#FFFFFF\" transform=\"scale(1.5)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:-33vw;--dy:39vh;--arc:-22.5vw;--lift:8.77vh;--sx:-7vmin;--sy:-2vmin;--delay:3.55s;--time:4.8s;--turn:316deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#bd55b1\" transform=\"scale(2.3)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#C6FF9E\" transform=\"scale(2.3)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:23vw;--dy:-48vh;--arc:5.5vw;--lift:-28.64vh;--sx:0vmin;--sy:-4vmin;--delay:2.05s;--time:4.8s;--turn:363deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#ef477f\" transform=\"scale(3.1)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#FFF6C8\" transform=\"scale(3.1)\"/></g></g></g><g class=\"bb-flight\" style=\"--dx:48vw;--dy:-22vh;--arc:18vw;--lift:-17.46vh;--sx:7vmin;--sy:-6vmin;--delay:3.8s;--time:4.8s;--turn:410deg\"><g class=\"bb-flip\"><g class=\"bb-day\"><use href=\"#bb59-petal\" fill=\"#f4c92e\" transform=\"scale(3.9)\"/></g><g class=\"bb-night\"><use href=\"#bb59-spark\" fill=\"#FFD977\" transform=\"scale(3.9)\"/></g></g></g></g></svg></svg>";
  var ID = 'cathi-boot-cover';

  function paint() {
    if (document.getElementById(ID)) return true;
    if (!document.body) return false;
    docEl.classList.add('cathi-booting');
    var d = document.createElement('div');
    d.id = ID;
    d.className = 'cd-discover bb-cover-burst';
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = S;
    document.body.appendChild(d);
    try { setTimeout(jets, 16); } catch (e) {}
    return true;
  }
  if (!paint()) {
    var o = new MutationObserver(function () {
      if (paint()) o.disconnect();
    });
    o.observe(document.documentElement, { childList: true, subtree: true });
  }

  var done = false;
  var pending = false;
  var t0 = Date.now();
  var MIN = 420;
  function finish() {
    if (done) return;
    var wait = MIN - (Date.now() - t0);
    if (wait > 0) {
      if (!pending) {
        pending = true;
        setTimeout(function () { pending = false; finish(); }, wait);
      }
      return;
    }
    done = true;
    var c = document.getElementById(ID);
    if (c) c.remove();
    docEl.classList.remove('cathi-booting', 'cathi-burst-dark');
    docEl.removeAttribute('data-cathi-ready');
  }
  function watch() {
    if (done) return;
    if (docEl.getAttribute('data-cathi-ready') === '1') { finish(); return; }
    setTimeout(watch, 50);
  }
  setTimeout(watch, 50);
  setTimeout(function () { if (!done) finish(); }, 12000);

function jets(){
  var cover=document.getElementById(ID);
  if(!cover||!window.DOMPoint)return;
  var shed=cover.querySelector(".bb-shed"),blades=cover.querySelector(".bb-blades");
  if(!shed||!blades||!shed.getCTM||!blades.getCTM)return;
  try{if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;}catch(e){}
  var NS="http://www.w3.org/2000/svg";
  var DARK=document.documentElement.classList.contains("cathi-burst-dark");
  var COLORS=DARK?["#FFF6C8","#FFD977","#8BFFE0","#93DBFF","#FFFFFF","#C6FF9E"]
                 :["#ef477f","#f4c92e","#36c99e","#3998d4","#ee923b","#bd55b1"];
  // 与 PHP 的 $clusters 完全一致：4 个叶片 × 3 簇花（900×1200 的叶片内部坐标）。
  // 必须先过叶片自己的 scale(.6) translate(-301.5,-317)，否则点会落在这个图形之外。
  var RAW=[[272,276],[248,249],[250,213],[352,272],[390,253],[441,249],[351,360],[387,399],[400,449],[252,378],[239,403],[204,414]];
  var PTS=[],zz;
  for(zz=0;zz<RAW.length;zz++)PTS.push([(RAW[zz][0]-301.5)*.6,(RAW[zz][1]-317)*.6]);
  /* v101-petal-fixed：发射点直接用叶片采样点。
     旧版 shedCTM^-1 x bladesCTM 在首帧布局未稳定时会把起点整体偏到画面左上；
     PTS 已是 blades/shed 共同的 rig 坐标系里的坐标，只需补偿叶片自身的 CSS rotate(18deg)。 */
  var alive=0,dead=false,BA=18*Math.PI/180,BCA=Math.cos(BA),BSA=Math.sin(BA);
  function shoot(seed,pt){
    if(dead||!cover.isConnected)return 0;
    if(!shed.appendChild)return 0;
    var p=pt||PTS[(Math.random()*PTS.length)|0];
    var px=p[0]*BCA-p[1]*BSA,py=p[0]*BSA+p[1]*BCA;
    var r0=Math.sqrt(px*px+py*py)*.9;
    var phi0=Math.atan2(py,px);
    var T=1.5+Math.random()*.65;              // 存活 1.5~2.15s
    var vr=300+Math.random()*520;             // 径向 300~820：慢的贴身成流，快的甩到屏外
    var om=(0.8+Math.random()*1.1)*(Math.random()<0.12?-1:1);    // 角速度，正=顺风车方向
    var wx=(Math.random()-.5)*90,wy=(Math.random()-.5)*90;       // 全局侧风
    var turn=200+Math.random()*360,sc=.62+Math.random()*.4;
    var N=7,fr=[],k,u,t,R,ph,x,y,op,s;
    for(k=0;k<=N;k++){
      u=k/N;t=u*T;
      R=r0+vr*T*.52*u*u*(1.5-.5*u);   // 出口慢 3 倍 → 近处挤成连续花流，末段加速甩开（.52 是归一化，保证终点≈0.85 屏高）
      ph=phi0+om*t*(.6+.4*u);         // 转角越飞越偏 → 弧线
      x=R*Math.cos(ph)+wx*u;y=R*Math.sin(ph)+wy*u;
      op=u<.05?u/.05:(u>.74?Math.max(0,1-(u-.74)/.26):1);
      s=sc*(u<.12?.86+.14*(u/.12):1+.06*Math.sin(u*3.1416));
      fr.push({transform:"translate("+x.toFixed(1)+"px,"+y.toFixed(1)+"px) rotate("+(turn*u).toFixed(1)+"deg) scale("+s.toFixed(3)+")",opacity:+op.toFixed(3)});
    }
    var g=document.createElementNS(NS,"g");
    g.setAttribute("class","bb-shot");
    var us=document.createElementNS(NS,"use");
    us.setAttribute("href",DARK?"#bb59-spark":"#bb59-flower");
    us.setAttribute("fill",COLORS[(Math.random()*COLORS.length)|0]);
    g.appendChild(us);shed.appendChild(g);
    if(!g.animate){g.parentNode.removeChild(g);return 0;}
    var an=g.animate(fr,{duration:T*1000,easing:"linear",fill:"forwards"});
    alive++;
    an.onfinish=function(){alive--;if(g.parentNode)g.parentNode.removeChild(g);};
    if(seed)an.currentTime=T*1000*seed;
    return 1;
  }
  // 开场先放几朵已经在半空中的，避免第一帧空场（不是集中的爆发）
  for(var i=0;i<14;i++)setTimeout(function(){var b=(i%3),q;for(q=0;q<4;q++)shoot(.08+Math.random()*.55,PTS[b+q*3]);},i*14);
  (function tick(){
    if(!cover.isConnected){dead=true;return;}
    if(alive<300){
      // 四个叶片各喷一朵（PTS 每 3 个一组 = 一个叶片），四个方向同时有花流，不会断
      var a=(Math.random()*3)|0,q;
      for(q=0;q<4;q++)shoot(0,PTS[a+q*3]);
    }
    setTimeout(tick,22+Math.random()*12);
  })();
}
})();

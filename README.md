# Camp Curiosity Archery

A browser archery game for Camp Curiosity, a summer day camp at 4425 Landisville Rd, Doylestown, PA.

Play it here: [https://archery.campcuriosity.com](https://archery.campcuriosity.com)

Drag back and release to aim and shoot. Choose Easy, Normal, or Hard, then play a 10-arrow range round, pop balloons, or hit moving marks. Best scores are saved on the device.

This is a static site: open `index.html` or serve the repo root. GitHub Pages hosts it from `main`.

## Controller

Xbox and other Bluetooth controllers work through `pad.js`. Hold A to draw, aim with the stick, let go to shoot. B puts the arrow back. Y mutes, Menu opens the menu.

## Stars and goals

`goals.js` runs the goals page, the "Goal done!" message and the 1 to 3 stars on end screens. The goal list and star scores are in the main `game.js`. Progress is saved in localStorage on each device.

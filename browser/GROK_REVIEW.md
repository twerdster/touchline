# Grok review of Touchline input

Grok supplied the camera patch and commentary code. These notes describe the integrated version. The live app performs no network requests for commentary.

## Camera and touch input

The broadcast camera controls ball picking. Each visor camera follows the torso’s measured rigid transform, including its roll. The feeds never steer the players. Pointer capture keeps a drag active over the control bar. The cursor ray intersects a plane one ball radius above the field.

Previously, projecting a point behind the lens could put an invisible ball target on screen. The revised `BallControl.frame()` in `src/cameras.js` transforms the world position into camera space first. A nonnegative camera-space Z value clears the target, hides the ring and disables pickup. A ball partly outside the image can still be grabbed on its visible edge. The method reuses two vectors and removes the pickup target during capture.

## Match-clock messages

Three taps within 700 ms of one another reveal one of four local messages. The next triple tap advances the sequence. `src/grok.js` contains the Tesla and SpaceX references, including two hidden just for source readers.

## Check the patch

Run `node --test test-grok.mjs`. It checks the message cycle and length, repeatability, an invisible ball behind the camera, partial visibility at the edge of the image and an active pointer capture. The browser integration checks also exercise real touch dragging and triple-tapping while paused.

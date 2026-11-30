// Build-time adaptations for our pinned Monaco ESM. Fail closed on upstream
// drift rather than shipping half of a coordinate-system change.
export function nativeTouchScroll(file, source) {
  const replace = (from, to) => {
    if (source.split(from).length !== 2) throw Error('Unexpected native scroll anchor in ' + file + ': ' + from);
    source = source.replace(from, () => to);
  };
  switch (file) {
    case 'editorScrollbar.js': {
      const anchor = "this.scrollbarDomNode.setPosition('absolute');";
      replace(anchor, `const doc = viewDomNode.domNode.ownerDocument;
        { // Desktop trial: use the same native viewport as mobile.
            const viewport = this.nativeViewport = doc.createElement('div');
            const spacer = this.nativeSpacer = doc.createElement('div');
            const lane = this.nativeLane = doc.createElement('div');
            viewport.className = 'te2-native-scroll';
            const nav = doc.defaultView.navigator;
            if (nav.userAgentData?.mobile || /Android|Mobile|iPhone|iPad|iPod/i.test(nav.userAgent)) spacer.className = 'te2-mobile-scroll-content';
            // Leave plain vertical wheel scrolling to the browser, before the
            // editor root's SmoothScrollableElement can consume the event.
            this._register(dom.addDisposableListener(viewport, 'wheel', e => {
                if (!e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey &&
                    Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.stopPropagation();
            }, {passive:true}));
            viewport.style.cssText = 'position:absolute;inset:0;overflow-y:auto;overflow-x:hidden;touch-action:pan-y;scrollbar-width:none;overflow-anchor:none';
            spacer.style.cssText = 'position:relative;overflow:clip;width:100%;overflow-anchor:none';
            lane.style.cssText = 'position:absolute;inset:0;overflow:clip';
            // Transparent to Monaco's hit-test path; lane replaces the original
            // scrollable ancestor for text, margin retains its original path.
            viewport.setAttribute('data-te2-scroll-wrapper','');
            spacer.setAttribute('data-te2-scroll-wrapper','');
            PartFingerprints.write(lane, 6 /* PartFingerprint.ScrollableElement */);
            viewport.appendChild(spacer);
            spacer.appendChild(lane);
            lane.appendChild(linesContent.domNode);
            this.scrollbarDomNode.domNode.style.pointerEvents = 'none';
            for (const bar of this.scrollbarDomNode.domNode.querySelectorAll('.scrollbar')) bar.style.pointerEvents = 'auto';
            const layout = context.viewLayout;
            const syncExtent = () => { spacer.style.height = layout.getScrollHeight() + 'px'; };
            syncExtent();
            let readingNative = false;
            this._register(dom.addDisposableListener(viewport, 'scroll', () => {
                readingNative = true;
                try { layout.setScrollPosition({scrollTop: Math.round(viewport.scrollTop)}, 1 /* ScrollType.Immediate */); }
                finally { readingNative = false; }
            }, {passive:true}));
            this._register(layout.onDidScroll(e => {
                if (e.scrollHeightChanged) syncExtent();
                if (!readingNative && e.scrollTopChanged && Math.abs(viewport.scrollTop - e.scrollTop) >= 1) viewport.scrollTop = e.scrollTop;
            }));
        }
        ` + anchor);
      const left = 'this.scrollbarDomNode.setLeft(layoutInfo.contentLeft);';
      replace(left, left + "\n        if (this.nativeLane) this.nativeLane.style.left = layoutInfo.contentLeft + 'px';");
      break;
    }
    case 'zoneWidget.js':
      replace('this.editor.addOverlayWidget(this._overlayWidget);', `this.editor.addOverlayWidget(this._overlayWidget);
            if (this.domNode.querySelector('.marker-widget')) {
                this.nativeMarkerParent = this.editor.getDomNode()?.querySelector('.te2-mobile-scroll-content');
                this.nativeMarkerParent?.appendChild(this.domNode);
            }`);
      replace("this.domNode.style.top = top + 'px';", "this.domNode.style.top = (this.nativeMarkerParent ? top + this.editor.getScrollTop() : top) + 'px';");
      break;
    case 'view.js':
      replace('new Margin(this._context)', 'new Margin(this._context, !!this._scrollbar.nativeViewport)');
      replace('new ViewLines(this._context, this._viewGpuContext, this._linesContent)', 'new ViewLines(this._context, this._viewGpuContext, this._linesContent, !!this._scrollbar.nativeViewport)');
      replace('this._overflowGuardContainer.appendChild(margin.getDomNode());', `if (this._scrollbar.nativeViewport) {
            this._overflowGuardContainer.domNode.appendChild(this._scrollbar.nativeViewport);
            this._scrollbar.nativeSpacer.appendChild(margin.getDomNode().domNode);
        } else {
            this._overflowGuardContainer.appendChild(margin.getDomNode());
        }`);
      break;
    case 'viewLines.js':
    case 'margin.js': {
      const args = file === 'margin.js' ? 'context' : 'context, viewGpuContext, linesContent';
      replace('constructor(' + args + ') {\n        super(context);', 'constructor(' + args + ', nativeVertical = false) {\n        super(context);\n        this.nativeVertical = nativeVertical;');
      replace('setTop(-adjustedScrollTop)', 'setTop(this.nativeVertical ? ' +
        (file === 'margin.js' ? 'ctx' : 'viewportData') + '.bigNumbersDelta : -adjustedScrollTop)');
      break;
    }
    case 'viewPart.js':
      replace('if (child.nodeType === child.ELEMENT_NODE)', "if (child.nodeType === child.ELEMENT_NODE && !child.hasAttribute('data-te2-scroll-wrapper'))");
      break;
    case 'touch.js': {
      const anchor = 'const evt = this.newGestureEvent(EventType.Start, touch.target);';
      replace(anchor, "data.nativePan = !!data.editorGesture && !!touch.target.closest?.('.te2-native-scroll .view-lines');\n            " + anchor);
      replace('this.dispatchEvent(evt);\n        }\n        if (this.dispatched)', `this.dispatchEvent(evt);
        }
        if (e.touches.length === 1 && this.activeTouches[e.touches.item(0).identifier]?.nativePan) {
            this.dispatched = false;
            return;
        }
        if (this.dispatched)`);
      replace('if (data.editorGesture) {\n                this.dispatched = true;', `if (data.editorGesture) {
                if (data.nativePan && e.touches.length === 1) {
                    const x = Math.abs(touch.pageX - data.initialPageX), y = Math.abs(touch.pageY - data.initialPageY);
                    if (!data.panAxis && Math.max(x, y) >= 5) data.panAxis = y >= x ? 'vertical' : 'horizontal';
                    if (data.panAxis !== 'horizontal') {
                        if (data.panAxis === 'vertical') { clearTimeout(data.holdTimer); data.editorGesture.cancel(); }
                        continue;
                    }
                }
                this.dispatched = true;`);
      break;
    }
    default: throw Error('Unknown Monaco scroll module: ' + file);
  }
  return source;
}

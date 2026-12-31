package lila.ui

trait SvgIcons:
  self: AssetHelper =>

  enum icons:
    case heart, `heart-outline`, prune, friends, `bell-outline`, search
    def svg = SvgHelper.svgUse(assetPath(s"images/icons/$this.svg"))

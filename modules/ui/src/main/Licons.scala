package lila.ui

trait SvgIcons:
  self: AssetHelper =>

  enum icons:
    case heart, `heart-outline`, prune, friends, `bell-outline`, search
    def svg = inlineSvgIcon(this.toString)

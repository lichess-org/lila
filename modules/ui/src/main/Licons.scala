package lila.ui

import lila.ui.ScalatagsTemplate.*

final class Licons(assetPath: String => Path):

  val Heart: Tag = SvgHelper.svgUse(assetPath("images/icons/heart.svg"))
  val HeartOutline: Tag = SvgHelper.svgUse(assetPath("images/icons/heart-outline.svg"))
  val Prune: Tag = SvgHelper.svgUse(assetPath("images/icons/prune.svg"))

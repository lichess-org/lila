package lila.ui

trait Helpers
    extends AssetHelper
    with FormHelper
    with UserHelper
    with DateHelper
    with HtmlHelper
    with NumberHelper
    with I18nHelper
    with StringHelper
    with GameHelper
    with FlashHelper
    with PaginatorHelper
    with TeamHelper:

  lazy val Licons = new lila.ui.Licons(assetPath)

  export ChessHelper.*

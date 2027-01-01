package controllers

import play.api.libs.json.Json

import lila.app.{ *, given }

final class I18n(env: Env) extends LilaController(env):

  def select = OpenBody:
    bindForm(lila.i18n.LangForm.select)(
      _ => notFound,
      code =>
        val lang = lila.i18n.LangPicker.byStr(code).err("Universe is collapsing")
        ctx.me.filterNot(_.lang contains lang.code).so {
          env.user.repo.setLang(_, lang)
        } >> negotiate(
          html =
            val redir = Redirect:
              lila.common.HTTPRequest.referer | routes.Lobby.home.url
            if ctx.isAnon
            then redir.withCookies(env.security.lilaCookie.withSession()(_ + ("lang" -> lang.code)))
            else redir
          ,
          Ok(Json.obj("lang" -> lang.code))
        )
    )

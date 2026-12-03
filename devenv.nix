{
  pkgs,
  lib,
  config,
  inputs,
  ...
}:
let
  pkgs-master = import inputs.nixpkgs-master { system = pkgs.stdenv.system; };
  pkgs-unstable = import inputs.nixpkgs-unstable { system = pkgs.stdenv.system; };
  sasso = inputs.sasso.packages.${pkgs.stdenv.system}.default;

  picfit = pkgs.buildGoModule rec {
    pname = "picfit";
    version = "0.15.1";
    src = pkgs.fetchFromGitHub {
      owner = "thoas";
      repo = "picfit";
      rev = version;
      hash = "sha256-k86ZB7UqwQMxkqZRaXnACvDzE2Kqp4tcyBq4zBYuFHQ=";
    };
    vendorHash = "sha256-h2DcKOzV+yLwZLOwq0XJR3V60fWRluyIA0eGauQ/fVM=";
    subPackages = [ "cmd/picfit" ];
    doCheck = false;
  };
  picfitConfig = pkgs.writeText "picfit.json" (
    builtins.toJSON {
      port = config.processes.picfit.ports.http.value;
      options.enable_upload = true;
      storage.src = {
        type = "fs";
        location = "${config.devenv.state}/picfit/";
      };
    }
  );

  lilaHost = "lila.localhost";
  port = name: toString config.processes.${name}.ports.http.value;
  caddyfile = pkgs.writeText "Caddyfile" ''
    {
      persist_config off
      servers {
        trusted_proxies static private_ranges
      }
    }

    http://:${port "caddy"} {
      @insecure not header X-Forwarded-Proto https
      redir @insecure https://${lilaHost}{uri}

      handle_path /display* {
        rewrite * /display
        reverse_proxy 127.0.0.1:${port "picfit"}
      }

      @websocket header Upgrade websocket
      reverse_proxy @websocket 127.0.0.1:${port "lila-ws"}
      reverse_proxy 127.0.0.1:${port "lila"}

      handle_errors 502 {
        handle @websocket {
          header Content-Type "text/plain; charset=utf-8"
          respond "lila-ws is not running. Start it with: devenv processes start lila-ws" 502
        }
        handle {
          header Content-Type "text/html; charset=utf-8"
          header Cache-Control "no-store"
          respond <<HTML
            <!doctype html>
            <html>
            <head>
            <meta charset="utf-8">
            <meta http-equiv="refresh" content="1">
            <title>lila is starting…</title>
            </head>
            <body style="background:#161512;color:#bababa;font-family:monospace;padding:2em">
            <pre>
               |\_    _ _      _
               /o \  | (_) ___| |__   ___  ___ ___   ___  _ __ __ _
             (_. ||  | | |/ __| '_ \ / _ \/ __/ __| / _ \| '__/ _` |
               /__\  | | | (__| | | |  __/\__ \__ \| (_) | | | (_| |
              )___(  |_|_|\___|_| |_|\___||___/___(_)___/|_|  \__, |
                                                               |___/

            lila is not running, or is still starting up.

            Start it with:

                devenv processes start lila

            This page reloads every second and will show lila once it is listening on port ${port "lila"}.
            </pre>
            </body>
            </html>
            HTML 502
        }
      }
    }
  '';
  javaOpts = opts: lib.concatStringsSep " " (lib.mapAttrsToList (k: v: "-D${k}=${toString v}") opts);
in
{
  env = {
    pnpm_config_pm_on_fail = "error";
    REDIS_URI = "redis://127.0.0.1:${toString config.processes.redis.ports.main.value}";
  };

  # https://devenv.sh/languages/
  languages = {
    java = {
      enable = true;
      jdk.package = pkgs.openjdk21;
    };
    scala = {
      enable = true;
      sbt.enable = true;
    };
    javascript = {
      enable = false; # it adds node_modules/.bin to the $PATH!
    };
  };

  # https://devenv.sh/services/
  services = {
    mongodb.enable = true;
    redis.enable = true;
  };

  process.proxy.enable = true;

  processes = {
    caddy = {
      exec = "exec ${pkgs.caddy}/bin/caddy run --adapter caddyfile --config ${caddyfile}";
      ports.http.allocate = 9660;
      proxy = {
        hostname = lilaHost;
        https.enable = true;
      };
    };
    lila = {
      start.enable = false;
      exec = "./lila.sh run";
      ports.http.allocate = 9663;
      env = {
        JAVA_TOOL_OPTIONS = javaOpts {
          "http.port" = config.processes.lila.ports.http.value;
          "net.domain" = lilaHost;
          "net.base_url" = "https://${lilaHost}";
          "net.socket.domains.0" = lilaHost;
          "memo.picfit.endpointGet" = "https://${lilaHost}";
          "memo.picfit.endpointPost" = "http://127.0.0.1:${port "picfit"}";
          "kamon.prometheus.lilaKey" = "localprom"; # https://lila.localhost/prometheus-metrics/localprom
          "kamon.enabled" = "true";
          "kamon.modules.influxdb.enabled" = "no";
          "kamon.metric.tick-interval" = "10s";
        };
      };
    };
    lila-ws = {
      start.enable = false;
      ports.http.allocate = 9664;
      env = {
        JAVA_TOOL_OPTIONS = javaOpts {
          "redis.uri" = config.env.REDIS_URI;
          "http.port" = config.processes.lila-ws.ports.http.value;
          "csrf.origin" = "https://${lilaHost}";
        };
      };
    };
    lila-fishnet = {
      start.enable = false;
      env = {
        REDIS_PORT = toString config.processes.redis.ports.main.value;
      };
    };
    fishnet-play = {
      start.enable = false;
    };
    fishnet-analyze = {
      start.enable = false;
    };
    picfit = {
      start.enable = false;
      exec = ''
        mkdir -p ${config.devenv.state}/picfit
        # placeholder images referenced by lila-db-seed users
        cp -n ${inputs.lila-docker}/docker/assets/*.png ${config.devenv.state}/picfit/ || true
        exec ${picfit}/bin/picfit -c ${picfitConfig}
      '';
      ports.http.allocate = 3001;
    };
    ui = {
      start.enable = false;
      exec = "./ui/build --watch --debug";
    };
  };

  packages = [
    pkgs-unstable.nodejs-slim
    pkgs-master.pnpm_12
    pkgs.git
    pkgs.svgo
    pkgs-master.oxlint
    pkgs-master.oxfmt
    pkgs-master.tsgolint
    pkgs.lint-staged
    pkgs-unstable.stylelint
    sasso
  ];

  tasks = {
    "lint:code" = {
      exec = "oxlint --type-aware";
    };
    "lint:style" = {
      exec = ''stylelint "ui/**/*.scss" --fix'';
    };
    "format:ui" = {
      exec = "oxfmt";
    };
    "clean:bin" = {
      # pnpm installs dynamically linked binaries there,
      # and forcefully adds the directory to the $PATH.
      exec = "rm -rf node_modules/.bin";
      before = [ "devenv:enterShell" ];
    };
  };
}

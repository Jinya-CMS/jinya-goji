update:
	go get -u ./...
	go mod tidy
	cd libgoji && cargo update

lint-rust:
	cd libgoji && cargo clippy --release

lint-go:
    go vet .

lint-frontend:
    bun run designer:lint
    bun run installer:lint

lint: lint-rust lint-go lint-frontend

build-rust:
	cd libgoji && cargo build --release

build-go:
    go build -o jinya-cms-goji app.go

build: build-rust build-go

start: build-rust
    go run app.go

compile-themes:
	for theme in themes/*; do \
		if [ -f "$theme/Cargo.toml" ]; then \
			(cd "$theme" && just compile) || exit $?; \
		fi; \
	done

test-themes:
	for theme in themes/*; do \
		if [ -f "$theme/Cargo.toml" ]; then \
			(cd "$theme" && just test) || exit $?; \
		fi \
	done

# Set TEST_EXTERNAL_SMTP=1 to also test the specified SMTP server.
test-go $connection_string="postgres://jinya:jinya@localhost:5339/jinya?sslmode=disable" $email_server="localhost:1625" $junit_report="": build-rust compile-themes
	email_host="${email_server%:*}"; \
	email_port="${email_server##*:}"; \
	if [ -n "{{junit_report}}" ]; then \
		mkdir -p "$(dirname "{{junit_report}}")"; \
		DATABASE_URL="$connection_string" MAILER_HOST="$email_host" MAILER_PORT="$email_port" bash -o pipefail -c 'go test -json -count=1 ./... 2>&1 | go-junit-report -parser gojson -set-exit-code -out "$1"' bash "{{junit_report}}"; \
	else \
		DATABASE_URL="$connection_string" MAILER_HOST="$email_host" MAILER_PORT="$email_port" go test -count=1 ./...; \
	fi

test-rust:
	cd libgoji && cargo test --workspace

test: test-go test-rust test-themes
    just test-playwright chromium
    just test-playwright firefox

test-playwright browser="chromium": compile-themes
    case {{quote(browser)}} in chromium|firefox) ;; *) printf 'Unsupported browser "%s"; use chromium or firefox.\n' {{quote(browser)}} >&2; exit 2 ;; esac
    cd tests/designer && DESIGNER_BROWSER={{quote(browser)}} bun run test

prepare-documentation:
	cd docs && bun install

build-documentation: prepare-documentation
    bunx @redocly/cli bundle openapi/v1/openapi.yaml > docs/apidocs.yml
    rm -rf docs/api
    cd docs && bun docusaurus gen-api-docs all

serve-documentation:
    cd docs && bun start

deploy-documentation: build-documentation
    cd docs && bun run build
    mv docs/build public

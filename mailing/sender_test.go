package mailing

import (
	"context"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/mail"
	"net/textproto"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"
)

type smtpResult struct {
	from, to, data string
	err            error
}

func startSMTPServer(t *testing.T, rejectRecipient bool) <-chan smtpResult {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	host, port, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("MAILER_HOST", host)
	t.Setenv("MAILER_PORT", port)
	t.Setenv("MAILER_FROM", "sender@example.test")
	t.Setenv("MAILER_USERNAME", "")
	t.Setenv("MAILER_PASSWORD", "")
	t.Setenv("MAILER_ENCRYPTION", "")
	t.Setenv("APP_LOG_LEVEL", "info")

	results := make(chan smtpResult, 1)
	go func() {
		var result smtpResult
		defer func() { results <- result }()
		conn, err := listener.Accept()
		if err != nil {
			result.err = err
			return
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
		proto := textproto.NewConn(conn)
		if result.err = proto.PrintfLine("220 localhost ESMTP"); result.err != nil {
			return
		}
		for {
			line, err := proto.ReadLine()
			if err != nil {
				result.err = err
				return
			}
			command, argument, _ := strings.Cut(line, " ")
			switch strings.ToUpper(command) {
			case "EHLO", "HELO":
				err = proto.PrintfLine("250 localhost")
			case "NOOP", "RSET":
				err = proto.PrintfLine("250 OK")
			case "MAIL":
				result.from = argument
				err = proto.PrintfLine("250 sender accepted")
			case "RCPT":
				result.to = argument
				if rejectRecipient {
					err = proto.PrintfLine("550 recipient rejected")
				} else {
					err = proto.PrintfLine("250 recipient accepted")
				}
			case "DATA":
				if err = proto.PrintfLine("354 send message"); err == nil {
					var data []byte
					data, err = io.ReadAll(proto.DotReader())
					result.data = string(data)
					if err == nil {
						err = proto.PrintfLine("250 message accepted")
					}
				}
			case "QUIT":
				result.err = proto.PrintfLine("221 goodbye")
				return
			default:
				err = fmt.Errorf("unexpected SMTP command %q", line)
			}
			if err != nil {
				result.err = err
				return
			}
		}
	}()
	return results
}

func receiveSMTPResult(t *testing.T, results <-chan smtpResult) smtpResult {
	t.Helper()
	select {
	case result := <-results:
		if result.err != nil {
			t.Fatalf("SMTP fixture: %v", result.err)
		}
		return result
	case <-time.After(6 * time.Second):
		t.Fatal("timed out waiting for SMTP exchange")
		return smtpResult{}
	}
}

func TestSendEmailSMTP(t *testing.T) {
	results := startSMTPServer(t, false)
	if err := sendEmailByRequest("Plain message", "<p>HTML message</p>", "Test subject", "recipient@example.test"); err != nil {
		t.Fatalf("sendEmailByRequest: %v", err)
	}
	result := receiveSMTPResult(t, results)
	if !strings.Contains(result.from, "<sender@example.test>") || !strings.Contains(result.to, "<recipient@example.test>") {
		t.Errorf("unexpected SMTP envelope: MAIL %s, RCPT %s", result.from, result.to)
	}
	message, err := mail.ReadMessage(strings.NewReader(result.data))
	if err != nil {
		t.Fatalf("parse message: %v", err)
	}
	for header, want := range map[string]string{
		"From": "sender@example.test", "To": "recipient@example.test", "Subject": "Test subject",
	} {
		if got := message.Header.Get(header); !strings.Contains(got, want) {
			t.Errorf("%s = %q, want %q", header, got, want)
		}
	}
	mediaType, params, err := mime.ParseMediaType(message.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" {
		t.Fatalf("Content-Type = %q, err = %v", message.Header.Get("Content-Type"), err)
	}
	parts := multipart.NewReader(message.Body, params["boundary"])
	gotBodies := make(map[string]string)
	for {
		part, err := parts.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		kind, _, err := mime.ParseMediaType(part.Header.Get("Content-Type"))
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(part)
		if err != nil {
			t.Fatal(err)
		}
		gotBodies[kind] = string(body)
	}
	for kind, want := range map[string]string{"text/plain": "Plain message", "text/html": "<p>HTML message</p>"} {
		if gotBodies[kind] != want {
			t.Errorf("%s body = %q, want %q", kind, gotBodies[kind], want)
		}
	}
}

func TestSendEmailRejectedRecipient(t *testing.T) {
	results := startSMTPServer(t, true)
	err := sendEmailByRequest("plain", "<p>html</p>", "subject", "recipient@example.test")
	if err == nil || !strings.Contains(err.Error(), "recipient rejected") {
		t.Errorf("expected SMTP recipient rejection, got %v", err)
	}
	result := receiveSMTPResult(t, results)
	if !strings.Contains(result.to, "<recipient@example.test>") || result.data != "" {
		t.Errorf("unexpected rejected transaction: %+v", result)
	}
}

func TestSendEmailExternalSMTP(t *testing.T) {
	if os.Getenv("TEST_EXTERNAL_SMTP") != "1" {
		t.Skip("set TEST_EXTERNAL_SMTP=1 to send to an external SMTP server")
	}
	if os.Getenv("MAILER_HOST") == "" || os.Getenv("MAILER_PORT") == "" {
		t.Fatal("MAILER_HOST and MAILER_PORT must be set for external SMTP")
	}
	port, err := strconv.Atoi(os.Getenv("MAILER_PORT"))
	if err != nil || port < 1 || port > 65535 {
		t.Fatal("MAILER_PORT must be a valid TCP port for external SMTP")
	}
	from := os.Getenv("MAILER_FROM")
	if from == "" {
		from = "sender@example.test"
		t.Setenv("MAILER_FROM", from)
	}
	to := os.Getenv("TEST_EXTERNAL_SMTP_TO")
	if to == "" {
		to = from
	}
	if err := sendEmailByRequest("External SMTP test", "<p>External SMTP test</p>", "SMTP integration test", to); err != nil {
		t.Fatalf("send email using configured external SMTP server: %v", err)
	}
}

func TestExternalSMTPConfiguration(t *testing.T) {
	for _, tt := range []struct {
		name, enabled, host, port, want string
		wantError                       bool
	}{
		{"disabled", "0", "", "", "SKIP", false},
		{"missing host", "1", "", "2525", "MAILER_HOST and MAILER_PORT must be set", true},
		{"missing port", "1", "127.0.0.1", "", "MAILER_HOST and MAILER_PORT must be set", true},
		{"invalid port", "1", "127.0.0.1", "invalid", "MAILER_PORT must be a valid TCP port", true},
		{"out of range port", "1", "127.0.0.1", "70000", "MAILER_PORT must be a valid TCP port", true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("TEST_EXTERNAL_SMTP", tt.enabled)
			t.Setenv("MAILER_HOST", tt.host)
			t.Setenv("MAILER_PORT", tt.port)
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestSendEmailExternalSMTP$", "-test.v")
			output, err := cmd.CombinedOutput()
			if (err != nil) != tt.wantError || !strings.Contains(string(output), tt.want) {
				t.Errorf("external SMTP test error = %v, output = %s; want error = %v and output containing %q", err, output, tt.wantError, tt.want)
			}
		})
	}
}

func TestExternalSMTPOptInUsesConfiguredEndpoint(t *testing.T) {
	results := startSMTPServer(t, false)
	t.Setenv("TEST_EXTERNAL_SMTP", "1")
	t.Setenv("TEST_EXTERNAL_SMTP_TO", "external-recipient@example.test")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestSendEmailExternalSMTP$", "-test.count=1")
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("external SMTP test failed: %v\n%s", err, output)
	}
	result := receiveSMTPResult(t, results)
	if !strings.Contains(result.from, "<sender@example.test>") || !strings.Contains(result.to, "<external-recipient@example.test>") {
		t.Errorf("unexpected SMTP envelope: MAIL %s, RCPT %s", result.from, result.to)
	}
	if !strings.Contains(result.data, "SMTP integration test") || !strings.Contains(result.data, "External SMTP test") {
		t.Errorf("external SMTP test message missing subject or body: %s", result.data)
	}
}

func TestSendEmailInvalidPort(t *testing.T) {
	t.Setenv("MAILER_HOST", "127.0.0.1")
	t.Setenv("MAILER_PORT", "70000")
	t.Setenv("MAILER_FROM", "sender@example.test")
	t.Setenv("MAILER_USERNAME", "")
	t.Setenv("MAILER_PASSWORD", "")
	t.Setenv("MAILER_ENCRYPTION", "")
	t.Setenv("APP_LOG_LEVEL", "info")
	if err := sendEmailByRequest("plain", "html", "subject", "recipient@example.test"); err == nil {
		t.Error("expected an error for an invalid port")
	}
}

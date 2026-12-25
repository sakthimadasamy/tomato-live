package com.tomato.common;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import org.springframework.http.HttpHeaders;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Browser EventSource cannot send an Authorization header, so SSE endpoints accept ?token=<jwt>.
 * Only applied to GET stream endpoints that have no Authorization header.
 */
public class JwtQueryParamFilter extends OncePerRequestFilter {
    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String token = req.getParameter("token");
        String path = req.getRequestURI();
        if ("GET".equals(req.getMethod()) && path.startsWith("/api/") && path.endsWith("/stream")
                && token != null && !token.isBlank() && req.getHeader(HttpHeaders.AUTHORIZATION) == null) {
            chain.doFilter(new BearerHeaderWrapper(req, token), res);
        } else {
            chain.doFilter(req, res);
        }
    }

    private static final class BearerHeaderWrapper extends HttpServletRequestWrapper {
        private final String bearer;

        BearerHeaderWrapper(HttpServletRequest req, String token) {
            super(req);
            this.bearer = "Bearer " + token;
        }

        @Override public String getHeader(String name) {
            return HttpHeaders.AUTHORIZATION.equalsIgnoreCase(name) ? bearer : super.getHeader(name);
        }

        @Override public Enumeration<String> getHeaders(String name) {
            if (HttpHeaders.AUTHORIZATION.equalsIgnoreCase(name)) return Collections.enumeration(java.util.List.of(bearer));
            return super.getHeaders(name);
        }

        @Override public Enumeration<String> getHeaderNames() {
            var names = new java.util.ArrayList<String>(Collections.list(super.getHeaderNames()));
            names.add(HttpHeaders.AUTHORIZATION);
            return Collections.enumeration(names);
        }
    }
}
